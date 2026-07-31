import { Router } from 'express';
import { z } from 'zod';
import { listJobs, getJob, createNewJob, updateJobById, removeJob } from '../controllers/job.controller.js';
import { authenticateUser } from '../middleware/auth.middleware.js';
import { validateBody } from '../middleware/validate.middleware.js';

const router = Router();

const jobSchema = z.object({
  title: z.string().min(2),
  description: z.string().min(10),
  requirements: z.array(z.string()).optional(),
  minExperience: z.number().nonnegative().optional(),
  blindMode: z.boolean().optional(),
  promptVersion: z.string().optional(),
});

const updateJobSchema = jobSchema.partial();

router.use(authenticateUser);

router.get('/', listJobs);
router.post('/', validateBody(jobSchema), createNewJob);
router.get('/:id', getJob);
router.put('/:id', validateBody(updateJobSchema), updateJobById);
router.delete('/:id', removeJob);

export default router;
