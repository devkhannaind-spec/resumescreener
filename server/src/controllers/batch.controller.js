import { randomUUID } from 'node:crypto';
import { getJobById } from '../models/job.model.js';
import { createBatch, getBatchForUser, getBatchesByJob } from '../models/batch.model.js';
import { createCandidatesBulk, getCandidatesByBatch } from '../models/candidate.model.js';
import { enqueueScreeningJob } from '../queues/screening.queue.js';
import { wakeWorker } from '../utils/wakeWorker.js';
import { ApiError } from '../utils/ApiError.js';
import { asyncHandler } from '../utils/asyncHandler.js';

// Nothing here touches Cloudinary or Groq: rows are inserted and jobs are
// enqueued, then the response goes out. The worker does the slow work.
export const uploadBatch = asyncHandler(async (req, res) => {
  const { jobId } = req.params;
  const files = req.files;

  if (!files || files.length === 0) {
    throw ApiError.badRequest('No files provided for batch processing');
  }

  const job = await getJobById(jobId, req.user.id);
  if (!job) {
    throw ApiError.notFound('Job not found');
  }

  const batchId = randomUUID();
  const batch = await createBatch({ id: batchId, jobId: job.id, totalCount: files.length });

  const candidates = await createCandidatesBulk(
    files.map((file) => ({
      batchId,
      originalFilename: file.originalname,
      mimeType: file.mimetype,
      sizeBytes: file.size,
    })),
  );

  await Promise.all(
    candidates.map((candidate, i) =>
      enqueueScreeningJob(`screen_${candidate.id}`, {
        candidateId: candidate.id,
        fileBufferBase64: files[i].buffer.toString('base64'),
      }),
    ),
  );

  wakeWorker();

  res.status(202).json({
    message: 'Batch uploaded and enqueued for screening',
    batch,
    candidates,
  });
});

export const getBatchStatus = asyncHandler(async (req, res) => {
  const { batchId } = req.params;
  const batch = await getBatchForUser(batchId, req.user.id);
  if (!batch) {
    throw ApiError.notFound('Batch not found');
  }

  const candidates = await getCandidatesByBatch(batchId);
  res.json({ batch, candidates });
});

export const listJobBatches = asyncHandler(async (req, res) => {
  const { jobId } = req.params;
  const job = await getJobById(jobId, req.user.id);
  if (!job) {
    throw ApiError.notFound('Job not found');
  }
  const batches = await getBatchesByJob(jobId);
  res.json({ batches });
});
