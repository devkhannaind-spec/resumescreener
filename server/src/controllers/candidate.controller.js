import { getCandidateForUser } from '../models/candidate.model.js';
import { getScreeningByCandidate, getRankedCandidatesForJob } from '../models/screening.model.js';
import { getAttemptsByCandidate } from '../models/attempt.model.js';
import { getJobById } from '../models/job.model.js';
import { updateCandidateStatus } from '../models/candidate.model.js';
import { enqueueScreeningJob } from '../queues/screening.queue.js';
import { wakeWorker } from '../utils/wakeWorker.js';
import { ApiError } from '../utils/ApiError.js';
import { asyncHandler } from '../utils/asyncHandler.js';

export const getCandidateDetails = asyncHandler(async (req, res) => {
  const candidate = await getCandidateForUser(req.params.id, req.user.id);
  if (!candidate) {
    throw ApiError.notFound('Candidate not found');
  }

  const screening = await getScreeningByCandidate(candidate.id);
  const attempts = await getAttemptsByCandidate(candidate.id);

  res.json({
    candidate,
    screening,
    attempts,
  });
});

export const getRankedCandidates = asyncHandler(async (req, res) => {
  const { jobId } = req.params;
  const limit = Number(req.query.limit) || 50;
  const offset = Number(req.query.offset) || 0;

  const job = await getJobById(jobId, req.user.id);
  if (!job) {
    throw ApiError.notFound('Job not found');
  }

  const rankings = await getRankedCandidatesForJob(jobId, { limit, offset });
  res.json({ rankings });
});

export const rescreenCandidate = asyncHandler(async (req, res) => {
  const candidate = await getCandidateForUser(req.params.id, req.user.id);
  if (!candidate) {
    throw ApiError.notFound('Candidate not found');
  }
  if (!candidate.file_public_id && !candidate.extracted_text) {
    throw ApiError.badRequest('Candidate file is not stored yet, try again shortly');
  }

  await updateCandidateStatus(candidate.id, 'pending');
  await enqueueScreeningJob(`rescreen_${candidate.id}`, {
    candidateId: candidate.id,
    isRescreen: true,
  });

  wakeWorker();

  res.status(202).json({ message: 'Candidate re-queued for screening' });
});
