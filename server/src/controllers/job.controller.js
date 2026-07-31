import { createJob, getJobById, getJobsByUser, updateJob, deleteJob } from '../models/job.model.js';
import { ApiError } from '../utils/ApiError.js';
import { asyncHandler } from '../utils/asyncHandler.js';

export const listJobs = asyncHandler(async (req, res) => {
  const jobs = await getJobsByUser(req.user.id);
  res.json({ jobs });
});

export const getJob = asyncHandler(async (req, res) => {
  const job = await getJobById(req.params.id, req.user.id);
  if (!job) {
    throw ApiError.notFound('Job not found');
  }
  res.json({ job });
});

export const createNewJob = asyncHandler(async (req, res) => {
  const { title, description, requirements, minExperience, blindMode, promptVersion } = req.body;
  const job = await createJob({
    userId: req.user.id,
    title,
    description,
    requirements,
    minExperience,
    blindMode,
    promptVersion,
  });
  res.status(201).json({ job });
});

export const updateJobById = asyncHandler(async (req, res) => {
  const existing = await getJobById(req.params.id, req.user.id);
  if (!existing) {
    throw ApiError.notFound('Job not found');
  }
  const job = await updateJob(req.params.id, req.user.id, req.body);
  res.json({ job });
});

export const removeJob = asyncHandler(async (req, res) => {
  const deleted = await deleteJob(req.params.id, req.user.id);
  if (!deleted) {
    throw ApiError.notFound('Job not found');
  }
  res.json({ message: 'Job deleted successfully' });
});
