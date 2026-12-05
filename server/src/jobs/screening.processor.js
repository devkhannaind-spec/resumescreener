import { getCandidateById, updateCandidateParsed, updateCandidateStatus, updateCandidateStorage } from '../models/candidate.model.js';
import { getJobById } from '../models/job.model.js';
import { getBatchById, incrementBatchCounts } from '../models/batch.model.js';
import { createAttempt } from '../models/attempt.model.js';
import { parseDocumentText } from '../services/parser.service.js';
import { processScreeningForCandidate } from '../services/screening.service.js';
import { uploadResumeBuffer } from '../services/upload.service.js';
import { publishBatchProgress } from '../queues/pubsub.js';
import { logger } from '../utils/logger.js';
import { contentHash } from '../utils/hash.js';
import { formatError } from '../utils/formatError.js';

export async function processScreeningJob(job) {
  const { candidateId, fileBufferBase64, isRescreen } = job.data;
  const startTime = Date.now();

  const candidate = await getCandidateById(candidateId);
  if (!candidate) {
    throw new Error(`Candidate #${candidateId} not found`);
  }

  const batch = await getBatchById(candidate.batch_id);
  if (!batch) {
    throw new Error(`Batch #${candidate.batch_id} not found for candidate #${candidateId}`);
  }

  const jobDetails = await getJobById(batch.job_id);
  if (!jobDetails) {
    throw new Error(`Job #${batch.job_id} not found`);
  }

  const attemptNo = (job.attemptsMade || 0) + 1;

  try {
    // Stage 0: Storage (best-effort when buffer is in memory so a Cloudinary
    // hiccup doesn't prevent parsing and AI scoring from completing).
    let buffer = null;
    let extractedText = null;

    if (fileBufferBase64) {
      buffer = Buffer.from(fileBufferBase64, 'base64');
      if (!candidate.file_url) {
        const uploadStart = Date.now();
        try {
          const uploaded = await uploadResumeBuffer(buffer, candidate.batch_id, candidate.original_filename);
          await updateCandidateStorage(candidate.id, { fileUrl: uploaded.url, filePublicId: uploaded.publicId });
          await createAttempt({
            candidateId: candidate.id,
            attemptNo,
            stage: 'storage',
            status: 'success',
            durationMs: Date.now() - uploadStart,
          });
        } catch (storageErr) {
          const storageMsg = formatError(storageErr);
          logger.warn(`Cloudinary upload failed for candidate #${candidate.id}: ${storageMsg}`);
          await createAttempt({
            candidateId: candidate.id,
            attemptNo,
            stage: 'storage',
            status: 'failed',
            errorMessage: storageMsg,
            durationMs: Date.now() - uploadStart,
          });
        }
      }
    } else if (candidate.file_url) {
      try {
        const response = await fetch(candidate.file_url);
        if (!response.ok) {
          throw new Error(`Failed to download stored file (HTTP ${response.status})`);
        }
        const arrayBuffer = await response.arrayBuffer();
        buffer = Buffer.from(arrayBuffer);
      } catch (downloadErr) {
        if (candidate.extracted_text) {
          logger.warn(`Falling back to stored extracted_text for rescreen of candidate #${candidate.id}: ${formatError(downloadErr)}`);
          extractedText = candidate.extracted_text;
        } else {
          throw downloadErr;
        }
      }
    } else if (candidate.extracted_text) {
      extractedText = candidate.extracted_text;
    } else {
      throw new Error('No resume file or extracted text available for screening');
    }

    // Stage 1: Parsing
    if (buffer) {
      await updateCandidateStatus(candidate.id, 'parsing');
      await publishBatchProgress({
        batchId: batch.id,
        jobId: batch.job_id,
        candidateId: candidate.id,
        status: 'parsing',
      });

      const parseStart = Date.now();
      const parsed = await parseDocumentText(
        buffer,
        candidate.mime_type,
        candidate.original_filename,
      );
      extractedText = parsed.extractedText;

      if (!extractedText) {
        throw new Error('Could not extract text from resume (file may be empty or an image-only scan)');
      }

      const hash = contentHash({
        text: extractedText,
        jobId: jobDetails.id,
        promptVersion: jobDetails.prompt_version || 'v1',
      });

      await updateCandidateParsed({
        id: candidate.id,
        extractedText,
        parsedName: parsed.parsedName,
        parsedEmail: parsed.parsedEmail,
        parsedPhone: parsed.parsedPhone,
        contentHash: hash,
      });

      await createAttempt({
        candidateId: candidate.id,
        attemptNo,
        stage: 'parsing',
        status: 'success',
        durationMs: Date.now() - parseStart,
      });
    }

    // Stage 2: Scoring
    await updateCandidateStatus(candidate.id, 'scoring');
    await publishBatchProgress({
      batchId: batch.id,
      jobId: batch.job_id,
      candidateId: candidate.id,
      status: 'scoring',
    });

    const scoreStart = Date.now();
    await processScreeningForCandidate({
      candidate,
      job: jobDetails,
      resumeText: extractedText,
    });

    await updateCandidateStatus(candidate.id, 'done');
    await createAttempt({
      candidateId: candidate.id,
      attemptNo,
      stage: 'scoring',
      status: 'success',
      durationMs: Date.now() - scoreStart,
    });

    if (!isRescreen) {
      const updatedBatch = await incrementBatchCounts(batch.id, { processed: 1, failed: 0 });
      await publishBatchProgress({
        batchId: batch.id,
        jobId: batch.job_id,
        candidateId: candidate.id,
        status: 'done',
        processedCount: updatedBatch.processed_count,
        failedCount: updatedBatch.failed_count,
        totalCount: updatedBatch.total_count,
        batchStatus: updatedBatch.status,
      });
    } else {
      await publishBatchProgress({
        batchId: batch.id,
        jobId: batch.job_id,
        candidateId: candidate.id,
        status: 'done',
        rescreen: true,
      });
    }

    return { candidateId: candidate.id, status: 'done' };
  } catch (err) {
    const errMsg = formatError(err);
    logger.error(`Failed candidate #${candidate.id} processing (attempt ${attemptNo}): ${errMsg}`);

    await createAttempt({
      candidateId: candidate.id,
      attemptNo,
      stage: 'processing',
      status: 'failed',
      errorMessage: errMsg,
      durationMs: Date.now() - startTime,
    });

    // BullMQ retries this same job on failure. Only the last attempt should
    // count toward batch totals and the candidate's terminal status, or a
    // 3-attempt retry policy would triple-count every failure.
    const maxAttempts = job.opts?.attempts || 1;
    const isFinalAttempt = attemptNo >= maxAttempts;

    if (!isFinalAttempt) {
      throw err;
    }

    await updateCandidateStatus(candidate.id, 'failed', errMsg);

    if (!isRescreen) {
      const updatedBatch = await incrementBatchCounts(batch.id, { processed: 0, failed: 1 });
      await publishBatchProgress({
        batchId: batch.id,
        jobId: batch.job_id,
        candidateId: candidate.id,
        status: 'failed',
        error: errMsg,
        processedCount: updatedBatch.processed_count,
        failedCount: updatedBatch.failed_count,
        totalCount: updatedBatch.total_count,
        batchStatus: updatedBatch.status,
      });
    } else {
      await publishBatchProgress({
        batchId: batch.id,
        jobId: batch.job_id,
        candidateId: candidate.id,
        status: 'failed',
        error: errMsg,
        rescreen: true,
      });
    }

    throw err;
  }
}
