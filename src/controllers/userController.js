import User from '../models/User.js';
import Quiz from '../models/Quiz.js';
import QuizAttempt from '../models/QuizAttempt.js';
import ExamInformation from '../models/ExamInformation.js';
import Result from '../models/Result.js';
import Violation from '../models/Violation.js';
import Question from '../models/Question.js';
import ApiError from '../utils/ApiError.js';
import asyncHandler from '../utils/asyncHandler.js';
import { serializeUser } from '../utils/serializers.js';

function escapeRegex(value = '') {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export const listUsers = asyncHandler(async (req, res) => {
  const { role = 'student', search = '', page = 1, limit = 20 } = req.query;
  const pageNumber = Math.max(1, Number(page));
  const limitNumber = Math.min(100, Math.max(1, Number(limit)));

  const query = {};
  if (role && role !== 'all') query.role = role;
  if (search) {
    const regex = new RegExp(escapeRegex(search), 'i');
    query.$or = [
      { name: regex },
      { email: regex },
      { studentId: regex },
      { rollNumber: regex },
      { department: regex },
      { subjectName: regex },
      { subjectCode: regex }
    ];
  }

  const [users, total] = await Promise.all([
    User.find(query)
      .sort({ createdAt: -1 })
      .skip((pageNumber - 1) * limitNumber)
      .limit(limitNumber),
    User.countDocuments(query)
  ]);

  const ids = users.map((user) => user._id);
  const attemptCounts = await QuizAttempt.aggregate([
    { $match: { student: { $in: ids } } },
    { $group: { _id: '$student', attempts: { $sum: 1 } } }
  ]);
  const attemptMap = new Map(attemptCounts.map((item) => [item._id.toString(), item.attempts]));

  res.json({
    success: true,
    data: {
      users: users.map((user) => ({
        ...serializeUser(user),
        attemptsCount: attemptMap.get(user._id.toString()) || 0
      })),
      pagination: {
        total,
        page: pageNumber,
        pages: Math.ceil(total / limitNumber) || 1,
        limit: limitNumber
      }
    }
  });
});

export const getUser = asyncHandler(async (req, res) => {
  const user = await User.findById(req.params.id);
  if (!user) throw new ApiError(404, 'User not found');

  const attempts = await QuizAttempt.find({ student: user._id })
    .populate('quiz', 'title subject totalMarks')
    .sort({ createdAt: -1 })
    .limit(20);

  res.json({
    success: true,
    data: { user: serializeUser(user), attempts }
  });
});

export const createUser = asyncHandler(async (req, res) => {
  const {
    name,
    email,
    password,
    role = 'student',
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
    teacherName,
    isActive = true
  } = req.body;

  if (['teacher', 'admin'].includes(role)) {
    throw new ApiError(400, 'Use the registration page to create teacher accounts.');
  }

  const normalizedEmail = typeof email === 'string' ? email.trim().toLowerCase() : email;
  const existing = await User.findOne({ email: normalizedEmail });
  if (existing) throw new ApiError(409, 'An account with this email already exists.');

  if (studentId) {
    const existingStudentId = await User.findOne({ studentId });
    if (existingStudentId) throw new ApiError(409, 'This student ID is already registered.');
  }

  const registrationNumber = rollNumber || studentId;
  if (registrationNumber) {
    const existingRollNumber = await User.findOne({ rollNumber: registrationNumber });
    if (existingRollNumber) throw new ApiError(409, 'This registration number is already registered.');
  }

  const user = await User.create({
    name,
    email,
    password,
    role,
    studentId: studentId || undefined,
    rollNumber: rollNumber || studentId || undefined,
    university: university || undefined,
    department,
    class: classValue || className || undefined,
    semester: semester || undefined,
    section: section || undefined,
    subjectName: subjectName || undefined,
    subjectCode: subjectCode || undefined,
    teacherName: teacherName || undefined,
    isActive
  });

  res.status(201).json({
    success: true,
    message: 'Student account created successfully.',
    data: { user: serializeUser(user) }
  });
});

export const updateUser = asyncHandler(async (req, res) => {
  const user = await User.findById(req.params.id);
  if (!user) throw new ApiError(404, 'User not found');

  const { name, email, studentId, rollNumber, department, university, class: classValue, className, semester, section, subjectName, subjectCode, teacherName, isActive, password } = req.body;
  const isSelf = user._id.toString() === req.user._id.toString();

  if (isSelf && isActive === false) {
    throw new ApiError(400, 'You cannot deactivate your own account.');
  }

  if (email) {
    const normalizedEmail = typeof email === 'string' ? email.trim().toLowerCase() : email;
    if (normalizedEmail !== user.email) {
      const existing = await User.findOne({ email: normalizedEmail, _id: { $ne: user._id } });
      if (existing) throw new ApiError(409, 'An account with this email already exists.');
      user.email = email;
    }
  }

  if (studentId !== undefined && studentId !== user.studentId) {
    if (studentId) {
      const existing = await User.findOne({ studentId, _id: { $ne: user._id } });
      if (existing) throw new ApiError(409, 'This student ID is already in use.');
    }
    user.studentId = studentId || undefined;
  }

  if (name !== undefined) user.name = name;
  if (department !== undefined) user.department = department;
  if (university !== undefined) user.university = university || undefined;
  if (classValue !== undefined || className !== undefined) user.class = classValue || className || undefined;
  if (semester !== undefined) user.semester = semester || undefined;
  if (section !== undefined) user.section = section || undefined;
  if (rollNumber !== undefined && rollNumber && rollNumber !== user.rollNumber) {
    const existing = await User.findOne({ rollNumber, _id: { $ne: user._id } });
    if (existing) throw new ApiError(409, 'This registration number is already in use.');
  }
  if (rollNumber !== undefined) user.rollNumber = rollNumber || undefined;
  if (subjectName !== undefined) user.subjectName = subjectName || undefined;
  if (subjectCode !== undefined) user.subjectCode = subjectCode || undefined;
  if (teacherName !== undefined) user.teacherName = teacherName || undefined;
  if (isActive !== undefined) user.isActive = isActive;
  if (password) user.password = password;

  await user.save();

  res.json({
    success: true,
    message: 'Account updated successfully.',
    data: { user: serializeUser(user) }
  });
});

export const resetPassword = asyncHandler(async (req, res) => {
  const user = await User.findById(req.params.id);
  if (!user) throw new ApiError(404, 'User not found');

  user.password = req.body.newPassword;
  await user.save();

  res.json({ success: true, message: 'Password reset successfully.' });
});

export const deleteUser = asyncHandler(async (req, res) => {
  const user = await User.findById(req.params.id);
  if (!user) throw new ApiError(404, 'User not found');

  if (user._id.toString() === req.user._id.toString()) {
    throw new ApiError(400, 'You cannot delete your own account.');
  }
  if (['teacher', 'admin'].includes(user.role)) {
    throw new ApiError(400, 'Teacher accounts cannot be deleted. Deactivate them instead.');
  }

  const attempts = await QuizAttempt.find({ student: user._id }).select('_id');
  const attemptIds = attempts.map((attempt) => attempt._id);

  await Promise.all([
    ExamInformation.deleteMany({ student: user._id }),
    Result.deleteMany({ student: user._id }),
    Violation.deleteMany({ student: user._id }),
    QuizAttempt.deleteMany({ student: user._id }),
    User.findByIdAndDelete(user._id)
  ]);

  res.json({
    success: true,
    message: 'Student account and related quiz records deleted.',
    data: { deletedAttempts: attemptIds.length }
  });
});
