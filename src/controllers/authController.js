import User from '../models/User.js';
import PasswordReset from '../models/PasswordReset.js';
import ApiError from '../utils/ApiError.js';
import asyncHandler from '../utils/asyncHandler.js';
import generateToken from '../utils/generateToken.js';
import {
  generateOtp as generateResetOtp,
  generateToken as generateResetToken,
  hashOtp,
  hashToken,
  verifyOtp
} from '../utils/passwordReset.js';
import { sendPasswordResetOtp } from '../services/emailService.js';
import { serializeUser } from '../utils/serializers.js';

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

const OTP_TTL_MS = 5 * 60 * 1000;
const RESET_TTL_MS = 10 * 60 * 1000;
const RESEND_COOLDOWN_MS = 60 * 1000;
const MAX_OTP_ATTEMPTS = 5;
const GENERIC_REQUEST_MESSAGE =
  'If an active student account exists for that email, a one-time code has been sent.';

export const requestPasswordReset = asyncHandler(async (req, res) => {
  const email = typeof req.body.email === 'string' ? req.body.email.trim().toLowerCase() : '';
  const user = await User.findOne({ email, role: 'student', isActive: true });
  const requestToken = generateResetToken();

  if (!user) {
    hashOtp(generateResetOtp());
    return res.json({
      success: true,
      message: GENERIC_REQUEST_MESSAGE,
      data: { requestToken, expiresIn: OTP_TTL_MS / 1000 }
    });
  }

  const now = new Date();
  await PasswordReset.updateMany(
    { userId: user._id, consumedAt: null },
    { $set: { consumedAt: now, otpHash: null, resetTokenHash: null } }
  );

  const otp = generateResetOtp();
  const passwordReset = await PasswordReset.create({
    userId: user._id,
    email: user.email,
    requestTokenHash: hashToken(requestToken),
    otpHash: hashOtp(otp),
    otpExpiresAt: new Date(now.getTime() + OTP_TTL_MS),
    expiresAt: new Date(now.getTime() + RESET_TTL_MS),
    attempts: 0,
    resendAvailableAt: new Date(now.getTime() + RESEND_COOLDOWN_MS),
    requestIp: req.ip
  });

  try {
    await sendPasswordResetOtp(user.email, otp);
  } catch (error) {
    passwordReset.consumedAt = now;
    passwordReset.otpHash = null;
    await passwordReset.save({ validateBeforeSave: false });
    console.error('[Password Reset Email]', error);
  }

  return res.json({
    success: true,
    message: GENERIC_REQUEST_MESSAGE,
    data: { requestToken, expiresIn: OTP_TTL_MS / 1000 }
  });
});

export const resendPasswordResetOtp = asyncHandler(async (req, res) => {
  const now = new Date();
  const passwordReset = await PasswordReset.findOne({
    requestTokenHash: hashToken(req.body.requestToken),
    consumedAt: null,
    verifiedAt: null
  });

  if (!passwordReset || passwordReset.expiresAt <= now) {
    throw new ApiError(400, 'This reset request is no longer valid. Please start again.');
  }

  if (passwordReset.resendAvailableAt && passwordReset.resendAvailableAt > now) {
    throw new ApiError(429, 'Please wait 60 seconds before requesting another code.');
  }

  const user = await User.findOne({
    _id: passwordReset.userId,
    role: 'student',
    isActive: true
  });
  if (!user) {
    passwordReset.consumedAt = now;
    passwordReset.otpHash = null;
    await passwordReset.save({ validateBeforeSave: false });
    throw new ApiError(400, 'This reset request is no longer valid. Please start again.');
  }

  const otp = generateResetOtp();
  passwordReset.otpHash = hashOtp(otp);
  passwordReset.otpExpiresAt = new Date(now.getTime() + OTP_TTL_MS);
  passwordReset.expiresAt = new Date(now.getTime() + RESET_TTL_MS);
  passwordReset.attempts = 0;
  passwordReset.resendAvailableAt = new Date(now.getTime() + RESEND_COOLDOWN_MS);
  passwordReset.requestIp = req.ip;
  await passwordReset.save({ validateBeforeSave: false });

  try {
    await sendPasswordResetOtp(user.email, otp);
  } catch (error) {
    passwordReset.consumedAt = now;
    passwordReset.otpHash = null;
    await passwordReset.save({ validateBeforeSave: false });
    console.error('[Password Reset Email]', error);
    throw new ApiError(503, 'Unable to send the code right now. Please try again later.');
  }

  return res.json({
    success: true,
    message: 'A new one-time code has been sent.',
    data: { retryAfter: RESEND_COOLDOWN_MS / 1000, expiresIn: OTP_TTL_MS / 1000 }
  });
});

export const verifyPasswordResetOtp = asyncHandler(async (req, res) => {
  const now = new Date();
  const passwordReset = await PasswordReset.findOne({
    requestTokenHash: hashToken(req.body.requestToken),
    consumedAt: null,
    verifiedAt: null
  });

  if (
    !passwordReset ||
    !passwordReset.otpHash ||
    passwordReset.otpExpiresAt <= now ||
    passwordReset.expiresAt <= now ||
    passwordReset.attempts >= MAX_OTP_ATTEMPTS
  ) {
    throw new ApiError(400, 'Invalid or expired code.');
  }

  if (!verifyOtp(req.body.otp, passwordReset.otpHash)) {
    passwordReset.attempts += 1;
    if (passwordReset.attempts >= MAX_OTP_ATTEMPTS) {
      passwordReset.consumedAt = now;
      passwordReset.otpHash = null;
    }
    await passwordReset.save({ validateBeforeSave: false });

    if (passwordReset.attempts >= MAX_OTP_ATTEMPTS) {
      throw new ApiError(429, 'Too many incorrect codes. Please request a new code.');
    }
    throw new ApiError(400, 'Invalid or expired code.');
  }

  const resetToken = generateResetToken();
  passwordReset.otpHash = null;
  passwordReset.attempts = 0;
  passwordReset.verifiedAt = now;
  passwordReset.resetTokenHash = hashToken(resetToken);
  passwordReset.expiresAt = new Date(now.getTime() + RESET_TTL_MS);
  await passwordReset.save({ validateBeforeSave: false });

  return res.json({
    success: true,
    message: 'Code verified. Choose a new password.',
    data: { resetToken, expiresIn: RESET_TTL_MS / 1000 }
  });
});

export const resetPassword = asyncHandler(async (req, res) => {
  const { resetToken, password, confirmPassword } = req.body;
  if (password !== confirmPassword) {
    throw new ApiError(422, 'Passwords do not match.');
  }

  const now = new Date();
  const passwordReset = await PasswordReset.findOne({
    resetTokenHash: hashToken(resetToken),
    verifiedAt: { $ne: null },
    consumedAt: null
  });

  if (!passwordReset || passwordReset.expiresAt <= now) {
    throw new ApiError(400, 'This password reset request is invalid or expired. Please start again.');
  }

  const user = await User.findOne({
    _id: passwordReset.userId,
    role: 'student',
    isActive: true
  }).select('+password');
  if (!user) {
    passwordReset.consumedAt = now;
    passwordReset.resetTokenHash = null;
    await passwordReset.save({ validateBeforeSave: false });
    throw new ApiError(400, 'This password reset request is invalid or expired. Please start again.');
  }

  user.password = password;
  await user.save();

  passwordReset.consumedAt = now;
  passwordReset.resetTokenHash = null;
  passwordReset.otpHash = null;
  await passwordReset.save({ validateBeforeSave: false });
  await PasswordReset.updateMany(
    { userId: user._id, consumedAt: null },
    { $set: { consumedAt: now, otpHash: null, resetTokenHash: null } }
  );

  return res.json({
    success: true,
    message: 'Password reset successfully. You can now sign in with your new password.'
  });
});
