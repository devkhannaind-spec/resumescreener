import { Router } from 'express';
import { getCandidateDetails, getRankedCandidates, rescreenCandidate } from '../controllers/candidate.controller.js';
import { authenticateUser } from '../middleware/auth.middleware.js';

const router = Router();

router.use(authenticateUser);

router.get('/jobs/:jobId/rankings', getRankedCandidates);
router.get('/candidates/:id', getCandidateDetails);
router.post('/candidates/:id/rescreen', rescreenCandidate);

export default router;
