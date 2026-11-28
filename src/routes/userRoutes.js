import { Router } from 'express';
import { body } from 'express-validator';
import {
  createUser,
  deleteUser,
  getUser,
  listUsers,
  resetPassword,
  updateUser
} from '../controllers/userController.js';
import { authenticate, authorizeTeacher } from '../middleware/auth.js';
import { validate } from '../middleware/validate.js';

const router = Router();

router.use(authenticate, authorizeTeacher);

router.get('/', listUsers);
router.get('/:id', getUser);

router.post(
  '/',
  [
    body('name').trim().notEmpty().withMessage('Name is required').isLength({ max: 100 }),
    body('email').isString().trim().isEmail().withMessage('A valid email is required').normalizeEmail(),
    body('password').isLength({ min: 6 }).withMessage('Password must be at least 6 characters'),
    body('studentId').optional({ values: 'falsy' }).trim().isLength({ max: 40 }),
    body('rollNumber').optional({ values: 'falsy' }).trim().isLength({ max: 40 }),
    body('department').optional({ values: 'falsy' }).trim().isLength({ max: 120 }),
    body('university').optional({ values: 'falsy' }).trim().isLength({ max: 120 }),
    body('semester').optional({ values: 'falsy' }).trim().isLength({ max: 40 }),
    body('section').optional({ values: 'falsy' }).trim().isLength({ max: 40 }),
    body('subjectName').optional({ values: 'falsy' }).trim().isLength({ max: 120 }),
    body('subjectCode')
      .optional({ values: 'falsy' })
      .trim()
      .matches(/^[A-Za-z]{2,12}-\d{2,4}$/)
      .withMessage('Subject code must look like DBMS-301'),
    body('teacherName').optional({ values: 'falsy' }).trim().isLength({ max: 120 }),
    body('isActive').optional().isBoolean()
  ],
  validate,
  createUser
);

router.put(
  '/:id',
  [
    body('name').optional().trim().notEmpty().isLength({ max: 100 }),
    body('email').optional().isString().trim().isEmail().normalizeEmail(),
    body('studentId').optional({ values: 'falsy' }).trim().isLength({ max: 40 }),
    body('rollNumber').optional({ values: 'falsy' }).trim().isLength({ max: 40 }),
    body('department').optional({ values: 'falsy' }).trim().isLength({ max: 120 }),
    body('university').optional({ values: 'falsy' }).trim().isLength({ max: 120 }),
    body('semester').optional({ values: 'falsy' }).trim().isLength({ max: 40 }),
    body('section').optional({ values: 'falsy' }).trim().isLength({ max: 40 }),
    body('subjectName').optional({ values: 'falsy' }).trim().isLength({ max: 120 }),
    body('subjectCode')
      .optional({ values: 'falsy' })
      .trim()
      .matches(/^[A-Za-z]{2,12}-\d{2,4}$/)
      .withMessage('Subject code must look like DBMS-301'),
    body('teacherName').optional({ values: 'falsy' }).trim().isLength({ max: 120 }),
    body('isActive').optional().isBoolean(),
    body('password').optional().isLength({ min: 6 }).withMessage('Password must be at least 6 characters')
  ],
  validate,
  updateUser
);

router.put(
  '/:id/password',
  [body('newPassword').isLength({ min: 6 }).withMessage('Password must be at least 6 characters')],
  validate,
  resetPassword
);

router.delete('/:id', deleteUser);

export default router;
