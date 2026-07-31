import { Router } from 'express';
import { uploadBatch, getBatchStatus, listJobBatches } from '../controllers/batch.controller.js';
import { authenticateUser } from '../middleware/auth.middleware.js';
import { upload } from '../middleware/upload.middleware.js';

const router = Router();

router.use(authenticateUser);

router.post('/jobs/:jobId/batches', upload.array('resumes', 100), uploadBatch);
router.get('/jobs/:jobId/batches', listJobBatches);
router.get('/batches/:batchId', getBatchStatus);

export default router;
