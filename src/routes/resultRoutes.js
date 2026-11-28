import { Router } from 'express';
import {
  exportResults,
  getMyResults,
  getResultByAttempt,
  getResultById,
  listAllResults
} from '../controllers/resultController.js';
import { authenticate, authorize, authorizeTeacher } from '../middleware/auth.js';

const router = Router();

router.use(authenticate);

router.get('/my', authorize('student'), getMyResults);
router.get('/student/my-results', authorize('student'), getMyResults);
router.get('/teacher/all-results', authorizeTeacher, listAllResults);
router.get('/export', authorizeTeacher, exportResults);
router.get('/teacher/export', authorizeTeacher, exportResults);
router.get('/', authorizeTeacher, listAllResults);
router.get('/attempt/:attemptId', getResultByAttempt);
router.get('/:id', getResultById);

export default router;
