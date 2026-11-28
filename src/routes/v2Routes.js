import { Router } from 'express';
import {
  createQuiz,
  listAvailableQuizzes,
  listStudentSubjects,
  listQuizzes,
  togglePublish
} from '../controllers/quizController.js';
import { startAttempt, submitAttempt } from '../controllers/attemptController.js';
import { getMyResults, listAllResults } from '../controllers/resultController.js';
import { authenticate, authorize, authorizeTeacher } from '../middleware/auth.js';

const router = Router();

router.use(authenticate);

router.get('/quiz/student/available', authorize('student'), listAvailableQuizzes);
router.get('/quiz/student/subjects', authorize('student'), listStudentSubjects);
router.get('/quiz/teacher/my-quizzes', authorizeTeacher, listQuizzes);
router.post('/quiz/create', authorizeTeacher, createQuiz);
router.patch('/quiz/publish/:id', authorizeTeacher, togglePublish);
router.post('/quiz/attempt/start/:id', authorize('student'), startAttempt);
router.post('/quiz/attempt/submit/:id', authorize('student'), submitAttempt);

router.get('/results/student/my-results', authorize('student'), getMyResults);
router.get('/results/teacher/all-results', authorizeTeacher, listAllResults);

export default router;
