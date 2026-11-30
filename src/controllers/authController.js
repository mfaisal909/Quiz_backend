import crypto from 'crypto';
import bcrypt from 'bcryptjs';
import User from '../models/User.js';
import PasswordReset from '../models/PasswordReset.js';
import ApiError from '../utils/ApiError.js';
import asyncHandler from '../utils/asyncHandler.js';
import generateToken from '../utils/generateToken.js';
import { serializeUser } from '../utils/serializers.js';
import { sendPasswordResetOtp } from '../services/emailService.js';

function authResponse(user) {
  return {
    token: generateToken(user),
    user: serializeUser(user)
  };
}

const SUBJECT_CODE_PATTERN = /^[A-Za-z]{2,12}-\d{2,4}$/;
const OTP_TTL_MS = 5 * 60 * 1000;
const RESET_TOKEN_TTL_MS = 10 * 60 * 1000;
const RESEND_COOLDOWN_MS = 60 * 1000;
const RESET_RECORD_TTL_MS = 30 * 60 * 1000;
const MAX_OTP_ATTEMPTS = 5;
const GENERIC_RESET_MESSAGE =
  'If an account with that email exists, a verification code has been sent.';
const INVALID_OTP_MESSAGE = 'Invalid or expired verification code.';
const INVALID_RESET_MESSAGE =
  'This password reset request is invalid or has expired. Please start again.';

function normalizeEmail(value) {
  return typeof value === 'string' ? value.trim().toLowerCase() : value;
}

function generateOtp() {
  return String(crypto.randomInt(0, 1000000)).padStart(6, '0');
}

function hashResetToken(token) {
  return crypto.createHash('sha256').update(token).digest('hex');
}

function resetTokenMatches(token, storedHash) {
  if (!token || !storedHash) return false;
  const candidate = Buffer.from(hashResetToken(token));
  const expected = Buffer.from(storedHash);
  return candidate.length === expected.length && crypto.timingSafeEqual(candidate, expected);
}

async function issuePasswordResetOtp(user, { enforceCooldown = false } = {}) {
  const now = Date.now();
  const record = await PasswordReset.findOne({ email: user.email }).select(
    '+otpHash +resetTokenHash'
  );

  if (
    enforceCooldown &&
    record?.lastSentAt &&
    now - record.lastSentAt.getTime() < RESEND_COOLDOWN_MS
  ) {
    return { throttled: true };
  }

  const otp = generateOtp();
  const otpHash = await bcrypt.hash(otp, 10);
  const target = record || new PasswordReset({ email: user.email });

  target.otpHash = otpHash;
  target.otpExpiresAt = new Date(now + OTP_TTL_MS);
  target.attempts = 0;
  target.lastSentAt = new Date(now);
  target.resetTokenHash = undefined;
  target.resetTokenExpiresAt = undefined;
  target.verifiedAt = undefined;
  target.expiresAt = new Date(now + RESET_RECORD_TTL_MS);

  await target.save();

  try {
    await sendPasswordResetOtp({
      to: user.email,
      name: user.name,
      otp,
      expiresMinutes: OTP_TTL_MS / 60000
    });
  } catch (error) {
    target.lastSentAt = undefined;
    await target.save().catch(() => {});
    throw error;
  }

  return { throttled: false };
}

function normalizeRole(value) {
  const role = (value || 'student').toString().toLowerCase();
  if (!['student', 'teacher'].includes(role)) {
    throw new ApiError(400, 'Only student and teacher accounts can be registered.');
  }
  return role;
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

export const forgotPassword = asyncHandler(async (req, res) => {
  const email = normalizeEmail(req.body.email);
  const user = await User.findOne({ email });

  if (user && user.isActive) {
    try {
      await issuePasswordResetOtp(user, { enforceCooldown: true });
    } catch (error) {
      console.error('[password-reset] Failed to send verification code:', error.message);
    }
  }

  res.json({
    success: true,
    message: GENERIC_RESET_MESSAGE
  });
});

export const resendResetOtp = asyncHandler(async (req, res) => {
  const email = normalizeEmail(req.body.email);
  const user = await User.findOne({ email });

  if (user && user.isActive) {
    try {
      await issuePasswordResetOtp(user, { enforceCooldown: true });
    } catch (error) {
      console.error('[password-reset] Failed to resend verification code:', error.message);
    }
  }

  res.json({
    success: true,
    message: GENERIC_RESET_MESSAGE
  });
});

export const verifyResetOtp = asyncHandler(async (req, res) => {
  const email = normalizeEmail(req.body.email);
  const otp = String(req.body.otp || '').trim();
  const record = await PasswordReset.findOne({ email }).select('+otpHash +resetTokenHash');

  if (
    !record ||
    !record.otpHash ||
    !record.otpExpiresAt ||
    record.otpExpiresAt.getTime() <= Date.now() ||
    record.attempts >= MAX_OTP_ATTEMPTS
  ) {
    throw new ApiError(400, INVALID_OTP_MESSAGE);
  }

  const isMatch = await bcrypt.compare(otp, record.otpHash);
  if (!isMatch) {
    record.attempts += 1;
    await record.save();
    throw new ApiError(400, INVALID_OTP_MESSAGE);
  }

  const resetToken = crypto.randomBytes(32).toString('hex');
  record.otpHash = undefined;
  record.otpExpiresAt = undefined;
  record.attempts = 0;
  record.verifiedAt = new Date();
  record.resetTokenHash = hashResetToken(resetToken);
  record.resetTokenExpiresAt = new Date(Date.now() + RESET_TOKEN_TTL_MS);
  record.expiresAt = new Date(Date.now() + RESET_RECORD_TTL_MS);
  await record.save();

  res.json({
    success: true,
    message: 'Verification successful. Create your new password.',
    data: {
      resetToken,
      expiresInSeconds: RESET_TOKEN_TTL_MS / 1000
    }
  });
});

export const resetPassword = asyncHandler(async (req, res) => {
  const email = normalizeEmail(req.body.email);
  const { resetToken, newPassword, confirmPassword } = req.body;

  if (newPassword !== confirmPassword) {
    throw new ApiError(400, 'Passwords do not match.');
  }

  const record = await PasswordReset.findOne({ email }).select('+resetTokenHash');
  if (
    !record ||
    !record.resetTokenHash ||
    !record.resetTokenExpiresAt ||
    record.resetTokenExpiresAt.getTime() <= Date.now() ||
    !resetTokenMatches(resetToken, record.resetTokenHash)
  ) {
    throw new ApiError(400, INVALID_RESET_MESSAGE);
  }

  const user = await User.findOne({ email }).select('+password');
  if (!user) {
    await PasswordReset.deleteOne({ _id: record._id });
    throw new ApiError(400, INVALID_RESET_MESSAGE);
  }
  if (!user.isActive) {
    throw new ApiError(403, 'This account has been deactivated. Contact your administrator.');
  }

  user.password = newPassword;
  await user.save();
  await PasswordReset.deleteOne({ _id: record._id });

  res.json({
    success: true,
    message: 'Your password has been reset successfully. You can now sign in with your new password.'
  });
});

