import { Router } from 'express';
import { body } from 'express-validator';
import {
  getAttempt,
  getAttemptViolations,
  getMyAttempts,
  listAllAttempts,
  recordViolation,
  resetAttempt,
  saveAnswer,
  submitAttempt
} from '../controllers/attemptController.js';
import { authenticate, authorize, authorizeTeacher } from '../middleware/auth.js';
import { validate } from '../middleware/validate.js';

const router = Router();

router.use(authenticate);

router.get('/my', authorize('student'), getMyAttempts);
router.get('/', authorizeTeacher, listAllAttempts);

router.get('/:id', getAttempt);
router.get('/:id/violations', getAttemptViolations);

router.patch(
  '/:id/answer',
  authorize('student'),
  [
    body('questionId').isMongoId().withMessage('Valid question ID is required'),
    body('selectedOptionIndex').custom((value) => {
      if (value === null || value === undefined) return true;
      return Number.isInteger(Number(value));
    }),
    body('currentQuestionIndex').optional({ nullable: true }).isInt({ min: 0 })
  ],
  validate,
  saveAnswer
);

router.post('/:id/submit', authorize('student'), submitAttempt);

router.post('/:id/reset', authorizeTeacher, resetAttempt);

router.post(
  '/:id/violations',
  authorize('student'),
  [body('type').optional().isString().isLength({ max: 50 })],
  validate,
  recordViolation
);

export default router;
