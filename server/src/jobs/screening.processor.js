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

  let attemptNo = (job.attemptsMade || 0) + 1;

  try {
    // Stage 0: Storage. The upload request only inserted rows and enqueued
    // this job with the raw bytes attached - Cloudinary never runs on the
    // request path, so this is where the file actually lands in storage.
    let buffer;
    if (fileBufferBase64) {
      buffer = Buffer.from(fileBufferBase64, 'base64');
      if (!candidate.file_url) {
        const uploadStart = Date.now();
        const uploaded = await uploadResumeBuffer(buffer, candidate.batch_id, candidate.original_filename);
        await updateCandidateStorage(candidate.id, { fileUrl: uploaded.url, filePublicId: uploaded.publicId });
        await createAttempt({
          candidateId: candidate.id,
          attemptNo,
          stage: 'storage',
          status: 'success',
          durationMs: Date.now() - uploadStart,
        });
      }
    } else {
      const response = await fetch(candidate.file_url);
      if (!response.ok) {
        throw new Error(`Failed to download stored file (HTTP ${response.status})`);
      }
      const arrayBuffer = await response.arrayBuffer();
      buffer = Buffer.from(arrayBuffer);
    }

    // Stage 1: Parsing
    await updateCandidateStatus(candidate.id, 'parsing');
    const parseStart = Date.now();

    const { extractedText, parsedName, parsedEmail, parsedPhone } = await parseDocumentText(
      buffer,
      candidate.mime_type,
      candidate.original_filename
    );

    const hash = contentHash({
      text: extractedText,
      jobId: jobDetails.id,
      promptVersion: jobDetails.prompt_version || 'v1',
    });

    await updateCandidateParsed({
      id: candidate.id,
      extractedText,
      parsedName,
      parsedEmail,
      parsedPhone,
      contentHash: hash,
    });

    await createAttempt({
      candidateId: candidate.id,
      attemptNo,
      stage: 'parsing',
      status: 'success',
      durationMs: Date.now() - parseStart,
    });

    // Stage 2: Scoring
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
    logger.error(`Failed candidate #${candidate.id} processing (attempt ${attemptNo}): ${err.message}`);

    await createAttempt({
      candidateId: candidate.id,
      attemptNo,
      stage: 'processing',
      status: 'failed',
      errorMessage: err.message,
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

    await updateCandidateStatus(candidate.id, 'failed', err.message);

    if (!isRescreen) {
      const updatedBatch = await incrementBatchCounts(batch.id, { processed: 0, failed: 1 });
      await publishBatchProgress({
        batchId: batch.id,
        jobId: batch.job_id,
        candidateId: candidate.id,
        status: 'failed',
        error: err.message,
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
        error: err.message,
        rescreen: true,
      });
    }

    throw err;
  }
}
