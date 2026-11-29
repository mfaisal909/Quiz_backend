import { Router } from 'express';
import { body } from 'express-validator';
import {
  changePassword,
  getMe,
  login,
  register,
  requestPasswordReset,
  resetPassword,
  resendPasswordResetOtp,
  updateProfile,
  verifyPasswordResetOtp
} from '../controllers/authController.js';
import { authenticate } from '../middleware/auth.js';
import { authLimiter, passwordResetLimiter } from '../middleware/rateLimiter.js';
import { validate } from '../middleware/validate.js';

const router = Router();

router.post(
  '/register',
  authLimiter,
  [
    body('name').trim().notEmpty().withMessage('Name is required').isLength({ max: 100 }),
    body('email').isString().trim().isEmail().withMessage('A valid email is required').normalizeEmail(),
    body('password')
      .isLength({ min: 6 })
      .withMessage('Password must be at least 6 characters'),
    body('role').optional({ values: 'falsy' }).isIn(['student', 'teacher']).withMessage('Role must be student or teacher'),
    body('studentId').optional({ values: 'falsy' }).trim().isLength({ max: 40 }),
    body('rollNumber').optional({ values: 'falsy' }).trim().isLength({ max: 40 }),
    body('department').optional({ values: 'falsy' }).trim().isLength({ max: 120 }),
    body('university').optional({ values: 'falsy' }).trim().isLength({ max: 120 }),
    body('teacherName').optional({ values: 'falsy' }).trim().isLength({ max: 120 }),
    body('subjectName').optional({ values: 'falsy' }).trim().isLength({ max: 120 }),
    body('subjectCode')
      .optional({ values: 'falsy' })
      .trim()
      .matches(/^[A-Za-z]{2,12}-\d{2,4}$/)
      .withMessage('Subject code must look like DBMS-301')
  ],
  validate,
  register
);

router.post(
  '/login',
  authLimiter,
  [
    body('email').isString().trim().isEmail().withMessage('A valid email is required').normalizeEmail(),
    body('password').notEmpty().withMessage('Password is required')
  ],
  validate,
  login
);

router.post(
  '/forgot-password',
  authLimiter,
  passwordResetLimiter,
  [body('email').isString().trim().isEmail().withMessage('A valid email is required').normalizeEmail()],
  validate,
  requestPasswordReset
);

router.post(
  '/forgot-password/resend',
  authLimiter,
  passwordResetLimiter,
  [
    body('requestToken')
      .matches(/^[a-f0-9]{64}$/i)
      .withMessage('A valid reset request is required')
  ],
  validate,
  resendPasswordResetOtp
);

router.post(
  '/forgot-password/verify',
  authLimiter,
  passwordResetLimiter,
  [
    body('requestToken')
      .matches(/^[a-f0-9]{64}$/i)
      .withMessage('A valid reset request is required'),
    body('otp')
      .matches(/^\d{6}$/)
      .withMessage('Enter the 6-digit code from your email')
  ],
  validate,
  verifyPasswordResetOtp
);

router.post(
  '/forgot-password/reset',
  authLimiter,
  passwordResetLimiter,
  [
    body('resetToken')
      .matches(/^[a-f0-9]{64}$/i)
      .withMessage('A valid password reset session is required'),
    body('password')
      .isLength({ min: 6, max: 72 })
      .withMessage('Password must be between 6 and 72 characters'),
    body('confirmPassword')
      .isString()
      .custom((value, { req }) => value === req.body.password)
      .withMessage('Passwords do not match')
  ],
  validate,
  resetPassword
);

router.get('/me', authenticate, getMe);

router.put(
  '/me',
  authenticate,
  [
    body('name').optional().trim().notEmpty().isLength({ max: 100 }),
    body('department').optional({ values: 'falsy' }).trim().isLength({ max: 120 }),
    body('university').optional({ values: 'falsy' }).trim().isLength({ max: 120 }),
    body('teacherName').optional({ values: 'falsy' }).trim().isLength({ max: 120 }),
    body('studentId').optional({ values: 'falsy' }).trim().isLength({ max: 40 }),
    body('rollNumber').optional({ values: 'falsy' }).trim().isLength({ max: 40 }),
    body('subjectName').optional({ values: 'falsy' }).trim().isLength({ max: 120 }),
    body('subjectCode')
      .optional({ values: 'falsy' })
      .trim()
      .matches(/^[A-Za-z]{2,12}-\d{2,4}$/)
      .withMessage('Subject code must look like DBMS-301')
  ],
  validate,
  updateProfile
);

router.put(
  '/me/password',
  authenticate,
  [
    body('currentPassword').notEmpty().withMessage('Current password is required'),
    body('newPassword').isLength({ min: 6 }).withMessage('New password must be at least 6 characters')
  ],
  validate,
  changePassword
);

export default router;
