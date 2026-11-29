import { createHash, randomBytes, randomInt, timingSafeEqual } from 'node:crypto';
import User from '../models/User.js';
import ApiError from '../utils/ApiError.js';
import asyncHandler from '../utils/asyncHandler.js';
import generateToken from '../utils/generateToken.js';
import { serializeUser } from '../utils/serializers.js';
import { assertMailConfigured, sendPasswordResetOtpEmail } from '../services/mailService.js';

function authResponse(user) {
  return {
    token: generateToken(user),
    user: serializeUser(user)
  };
}

const SUBJECT_CODE_PATTERN = /^[A-Za-z]{2,12}-\d{2,4}$/;

function normalizeRole(value) {
  const role = (value || 'student').toString().toLowerCase();
  if (!['student', 'teacher'].includes(role)) {
    throw new ApiError(400, 'Only student and teacher accounts can be registered.');
  }
  return role;
}

const RESET_TOKEN_BYTES = 32;
const OTP_TTL_MS = 5 * 60 * 1000;
const OTP_RESEND_COOLDOWN_MS = 60 * 1000;
const OTP_RESEND_COOLDOWN_SECONDS = 60;
const MAX_OTP_ATTEMPTS = 5;
const GENERIC_OTP_MESSAGE =
  'If an active student account exists for that email, a verification code has been sent.';

function normalizeEmail(value) {
  return typeof value === 'string' ? value.trim().toLowerCase() : value;
}

function sha256(value) {
  return createHash('sha256').update(value).digest('hex');
}

function hashesEqual(left, right) {
  if (typeof left !== 'string' || typeof right !== 'string' || left.length !== right.length) {
    return false;
  }
  return timingSafeEqual(Buffer.from(left, 'hex'), Buffer.from(right, 'hex'));
}

function generateOtp() {
  return randomInt(0, 1_000_000).toString().padStart(6, '0');
}

function passwordResetTtlMs() {
  const configured = Number(process.env.RESET_TOKEN_TTL_MINUTES);
  const minutes = Number.isFinite(configured) && configured > 0 ? configured : 30;
  return minutes * 60 * 1000;
}

export const register = asyncHandler(async (req, res) => {
  const {
    name,
    email,
    password,
    role: requestedRole,
    studentId,
    rollNumber,
    department,
    university,
    class: classValue,
    className,
    semester,
    section,
    subjectName,
    subjectCode,
    teacherName
  } = req.body;
  const role = normalizeRole(requestedRole);

  if (role === 'teacher') {
    if (!subjectName || !subjectName.trim()) {
      throw new ApiError(400, 'Subject name is required for teacher accounts.');
    }
    if (!subjectCode || !SUBJECT_CODE_PATTERN.test(subjectCode)) {
      throw new ApiError(400, 'A valid subject code is required for teacher accounts (for example DBMS-301).');
    }
  }

  const normalizedEmail = typeof email === 'string' ? email.trim().toLowerCase() : email;
  const existing = await User.findOne({ email: normalizedEmail });
  if (existing) {
    throw new ApiError(409, 'An account with this email already exists.');
  }

  if (role === 'student') {
    const registrationNumber = rollNumber || studentId;
    if (studentId) {
      const existingStudentId = await User.findOne({ studentId });
      if (existingStudentId) {
        throw new ApiError(409, 'This student ID is already registered.');
      }
    }
    if (registrationNumber) {
      const existingRollNumber = await User.findOne({ rollNumber: registrationNumber });
      if (existingRollNumber) {
        throw new ApiError(409, 'This registration number is already registered.');
      }
    }
  }

  const user = await User.create({
    name,
    email,
    password,
    role,
    studentId: role === 'student' ? studentId || undefined : undefined,
    rollNumber: role === 'student' ? rollNumber || studentId || undefined : undefined,
    university: university || undefined,
    department,
    class: classValue || className || undefined,
    semester: semester || undefined,
    section: section || undefined,
    subjectName: role === 'teacher' ? subjectName : undefined,
    subjectCode: role === 'teacher' ? subjectCode : undefined,
    teacherName: role === 'student' ? teacherName || undefined : undefined
  });

  res.status(201).json({
    success: true,
    message: role === 'teacher' ? 'Teacher account created successfully.' : 'Account created successfully.',
    data: authResponse(user)
  });
});

export const login = asyncHandler(async (req, res) => {
  const { email, password } = req.body;

  const normalizedEmail = typeof email === 'string' ? email.trim().toLowerCase() : email;
  const user = await User.findOne({ email: normalizedEmail }).select('+password');
  if (!user) {
    throw new ApiError(401, 'Invalid email or password.');
  }
  if (!user.isActive) {
    throw new ApiError(403, 'This account has been deactivated. Contact your administrator.');
  }

  let isMatch = false;
  try {
    isMatch = await user.comparePassword(password);
  } catch {
    isMatch = false;
  }
  if (!isMatch) {
    throw new ApiError(401, 'Invalid email or password.');
  }

  user.lastLoginAt = new Date();
  await user.save({ validateBeforeSave: false });

  res.json({
    success: true,
    message: 'Logged in successfully.',
    data: authResponse(user)
  });
});

export const getMe = asyncHandler(async (req, res) => {
  res.json({
    success: true,
    data: { user: serializeUser(req.user) }
  });
});

export const updateProfile = asyncHandler(async (req, res) => {
  const { name, department, university, studentId, rollNumber, class: classValue, className, semester, section, subjectName, subjectCode, teacherName } = req.body;

  if (studentId && studentId !== req.user.studentId) {
    const existing = await User.findOne({ studentId, _id: { $ne: req.user._id } });
    if (existing) throw new ApiError(409, 'This student ID is already in use.');
  }

  if (rollNumber !== undefined && rollNumber && rollNumber !== req.user.rollNumber) {
    const existing = await User.findOne({ rollNumber, _id: { $ne: req.user._id } });
    if (existing) throw new ApiError(409, 'This registration number is already in use.');
  }

  if (subjectCode && !SUBJECT_CODE_PATTERN.test(subjectCode)) {
    throw new ApiError(400, 'Subject code must look like DBMS-301.');
  }

  if (name !== undefined) req.user.name = name;
  if (department !== undefined) req.user.department = department;
  if (university !== undefined) req.user.university = university || undefined;
  if (classValue !== undefined || className !== undefined) req.user.class = classValue || className || undefined;
  if (semester !== undefined) req.user.semester = semester || undefined;
  if (section !== undefined) req.user.section = section || undefined;

  if (req.user.role === 'teacher') {
    if (subjectName !== undefined) req.user.subjectName = subjectName || undefined;
    if (subjectCode !== undefined) req.user.subjectCode = subjectCode || undefined;
  } else {
    const previousStudentId = req.user.studentId;
    if (studentId !== undefined) req.user.studentId = studentId || undefined;
    if (rollNumber !== undefined) {
      req.user.rollNumber = rollNumber || undefined;
    } else if (studentId !== undefined && (!req.user.rollNumber || req.user.rollNumber === previousStudentId)) {
      req.user.rollNumber = studentId || undefined;
    }
    if (teacherName !== undefined) req.user.teacherName = teacherName || undefined;
  }

  await req.user.save();

  res.json({
    success: true,
    message: 'Profile updated successfully.',
    data: { user: serializeUser(req.user) }
  });
});

export const changePassword = asyncHandler(async (req, res) => {
  const { currentPassword, newPassword } = req.body;

  const user = await User.findById(req.user._id).select('+password');
  const isMatch = await user.comparePassword(currentPassword);
  if (!isMatch) {
    throw new ApiError(400, 'Current password is incorrect.');
  }

  user.password = newPassword;
  await user.save();

  res.json({
    success: true,
    message: 'Password changed successfully.'
  });
});

async function issuePasswordResetOtp(user) {
  const now = new Date();
  const lastSentAt = user.passwordResetOtpLastSentAt
    ? new Date(user.passwordResetOtpLastSentAt).getTime()
    : 0;
  if (now.getTime() - lastSentAt < OTP_RESEND_COOLDOWN_MS) return;

  const otp = generateOtp();
  user.passwordResetOtpHash = sha256(otp);
  user.passwordResetOtpExpiresAt = new Date(now.getTime() + OTP_TTL_MS);
  user.passwordResetOtpAttempts = 0;
  user.passwordResetOtpLastSentAt = now;
  await user.save({ validateBeforeSave: false });

  try {
    await sendPasswordResetOtpEmail({
      email: user.email,
      otp,
      expiresInMinutes: 5
    });
  } catch {
    console.error('[password-reset] Password reset email could not be delivered.');
  }
}

export const requestPasswordResetOtp = asyncHandler(async (req, res) => {
  assertMailConfigured();

  const user = await User.findOne({
    email: normalizeEmail(req.body.email),
    role: 'student',
    isActive: true
  }).select(
    '+passwordResetOtpHash +passwordResetOtpExpiresAt +passwordResetOtpAttempts +passwordResetOtpLastSentAt'
  );

  if (user) {
    await issuePasswordResetOtp(user);
  }

  res.json({
    success: true,
    message: GENERIC_OTP_MESSAGE,
    resendAvailableIn: OTP_RESEND_COOLDOWN_SECONDS
  });
});

export const forgotPassword = requestPasswordResetOtp;
export const resendOtp = requestPasswordResetOtp;

export const verifyOtp = asyncHandler(async (req, res) => {
  const { email, otp } = req.body;
  const user = await User.findOne({
    email: normalizeEmail(email),
    role: 'student',
    isActive: true
  }).select('+passwordResetOtpHash +passwordResetOtpExpiresAt +passwordResetOtpAttempts');

  const invalidCode = () => new ApiError(400, 'Invalid or expired verification code.');
  const now = new Date();
  if (
    !user ||
    !user.passwordResetOtpHash ||
    !user.passwordResetOtpExpiresAt ||
    user.passwordResetOtpExpiresAt <= now ||
    (user.passwordResetOtpAttempts || 0) >= MAX_OTP_ATTEMPTS
  ) {
    throw invalidCode();
  }

  if (!hashesEqual(sha256(otp), user.passwordResetOtpHash)) {
    const attempts = (user.passwordResetOtpAttempts || 0) + 1;
    if (attempts >= MAX_OTP_ATTEMPTS) {
      await User.updateOne(
        { _id: user._id },
        {
          $set: {
            passwordResetOtpHash: undefined,
            passwordResetOtpExpiresAt: undefined,
            passwordResetOtpAttempts: attempts
          }
        }
      );
    } else {
      await User.updateOne({ _id: user._id }, { $inc: { passwordResetOtpAttempts: 1 } });
    }
    throw invalidCode();
  }

  const resetTtlMs = passwordResetTtlMs();
  const resetToken = randomBytes(RESET_TOKEN_BYTES).toString('hex');
  user.passwordResetTokenHash = sha256(resetToken);
  user.passwordResetExpiresAt = new Date(now.getTime() + resetTtlMs);
  user.passwordResetOtpHash = undefined;
  user.passwordResetOtpExpiresAt = undefined;
  user.passwordResetOtpAttempts = 0;
  await user.save({ validateBeforeSave: false });

  res.json({
    success: true,
    message: 'Verification code confirmed.',
    data: { resetToken, expiresInSeconds: Math.floor(resetTtlMs / 1000) }
  });
});

export const resetPassword = asyncHandler(async (req, res) => {
  const { token, newPassword } = req.body;
  const user = await User.findOne({
    passwordResetTokenHash: sha256(token),
    passwordResetExpiresAt: { $gt: new Date() },
    role: 'student',
    isActive: true
  }).select('+passwordResetTokenHash +passwordResetExpiresAt');

  if (!user) {
    throw new ApiError(400, 'This password reset session is invalid or has expired.');
  }

  user.password = newPassword;
  user.passwordResetTokenHash = undefined;
  user.passwordResetExpiresAt = undefined;
  user.passwordResetOtpHash = undefined;
  user.passwordResetOtpExpiresAt = undefined;
  user.passwordResetOtpAttempts = 0;
  await user.save();

  res.json({
    success: true,
    message: 'Password reset successfully. You can now sign in with your new password.'
  });
});


