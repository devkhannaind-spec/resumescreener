import { Router } from 'express';
import authRoutes from './auth.routes.js';
import jobRoutes from './job.routes.js';
import batchRoutes from './batch.routes.js';
import candidateRoutes from './candidate.routes.js';

const router = Router();

router.use('/auth', authRoutes);
router.use('/jobs', jobRoutes);
router.use('/', batchRoutes);
router.use('/', candidateRoutes);

export default router;
