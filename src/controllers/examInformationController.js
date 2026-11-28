import ExamInformation from '../models/ExamInformation.js';
import Quiz from '../models/Quiz.js';
import QuizAttempt from '../models/QuizAttempt.js';
import RegisteredStudent from '../models/RegisteredStudent.js';
import ApiError from '../utils/ApiError.js';
import asyncHandler from '../utils/asyncHandler.js';
import { getAvailability, serializeExamInformation } from '../utils/serializers.js';
import { canStudentAccessQuiz, canStudentAccessQuizForRoll } from '../utils/quizAccess.js';

const SUBJECT_CODE_PATTERN = /^[A-Za-z]{2,12}-\d{2,4}$/;

function normalizeText(value = '') {
  return value.toString().trim().replace(/\s+/g, ' ');
}

function requireText(value, label, maxLength = 120) {
  const text = normalizeText(value);
  if (!text) throw new ApiError(400, `${label} is required.`);
  if (text.length > maxLength) throw new ApiError(400, `${label} cannot exceed ${maxLength} characters.`);
  return text;
}

function assertMatches(actual, expected, label) {
  if (!expected) return;
  if (normalizeText(actual).toLowerCase() !== normalizeText(expected).toLowerCase()) {
    throw new ApiError(400, `${label} does not match the registered exam details.`);
  }
}

export const submitExamInformation = asyncHandler(async (req, res) => {
  const quiz = await Quiz.findById(req.params.quizId).populate('createdBy', 'name subjectName subjectCode');
  if (!quiz || !quiz.isPublished) throw new ApiError(404, 'Quiz not found');

  const availability = getAvailability(quiz);
  if (availability === 'upcoming') {
    throw new ApiError(403, `This quiz opens on ${new Date(quiz.startTime).toLocaleString()}.`);
  }
  if (availability === 'ended') {
    throw new ApiError(403, 'This quiz is no longer accepting attempts.');
  }

  const fullName = requireText(req.body.fullName, 'Full name', 100);
  const rollNumber = requireText(req.body.rollNumber, 'Roll number', 40);
  const department = requireText(req.body.department, 'Department', 120);
  const subjectName = requireText(req.body.subjectName, 'Subject name', 120);
  const subjectCode = requireText(req.body.subjectCode, 'Subject code', 20).toUpperCase();
  const examTitle = requireText(req.body.examTitle, 'Exam title', 150);

  if (!SUBJECT_CODE_PATTERN.test(subjectCode)) {
    throw new ApiError(400, 'Subject code must look like DBMS-301.');
  }

  assertMatches(fullName, req.user.name, 'Full name');
  assertMatches(rollNumber, req.user.rollNumber || req.user.studentId, 'Roll number');
  assertMatches(department, req.user.department, 'Department');
  assertMatches(subjectName, quiz.subjectName || quiz.subject || quiz.createdBy?.subjectName, 'Subject name');
  assertMatches(subjectCode, quiz.subjectCode || quiz.createdBy?.subjectCode, 'Subject code');
  assertMatches(examTitle, quiz.title, 'Exam title');

  const rollAllowed = await canStudentAccessQuizForRoll(rollNumber, quiz);
  if (!rollAllowed) {
    throw new ApiError(403, 'Access Denied! Your roll number is not authorized for this quiz. Please contact your teacher.');
  }

  if (quiz.rollNumberStart && quiz.rollNumberEnd) {
    const allowed = await canStudentAccessQuiz(req.user, quiz);
    if (!allowed) {
      throw new ApiError(403, 'Access Denied! Your roll number is not authorized for this quiz. Please contact your teacher.');
    }
  } else {
    const registeredStudent = await RegisteredStudent.findOne({
      rollNumber: rollNumber,
      class: quiz.class,
      semester: quiz.semester,
      section: quiz.section,
      subjectCode: quiz.subjectCode || quiz.createdBy?.subjectCode,
      createdBy: quiz.createdBy,
      isActive: true
    });
    if (!registeredStudent) {
      throw new ApiError(403, 'Access Denied! Your roll number is not registered for this class. Please contact your teacher.');
    }
  }

  const examInformation = await ExamInformation.create({
    student: req.user._id,
    quiz: quiz._id,
    fullName,
    rollNumber,
    department,
    subjectName,
    subjectCode,
    examTitle,
    ipAddress: req.ip,
    userAgent: req.get('user-agent')
  });

  let userChanged = false;
  const backfill = (field, value) => {
    if (!req.user[field] && value) {
      req.user[field] = value;
      userChanged = true;
    }
  };
  backfill('rollNumber', req.user.studentId ? undefined : rollNumber);
  backfill('university', quiz.university);
  backfill('department', department);
  backfill('class', quiz.class);
  backfill('semester', quiz.semester);
  backfill('section', quiz.section);
  backfill('subjectName', subjectName);
  backfill('subjectCode', subjectCode);
  backfill('teacherName', quiz.createdBy?.name);
  if (userChanged) {
    await req.user.save({ validateBeforeSave: false });
  }

  res.status(201).json({
    success: true,
    message: 'Examination information verified. You can start the quiz now.',
    data: { examInformation: serializeExamInformation(examInformation) }
  });
});

export async function loadVerifiedExamInformation({ examInfoId, studentId, quizId }) {
  if (!examInfoId) {
    throw new ApiError(400, 'Complete the examination information form before starting the quiz.');
  }

  const examInformation = await ExamInformation.findById(examInfoId);
  if (!examInformation) {
    throw new ApiError(404, 'Examination information not found. Please fill the form again.');
  }
  if (examInformation.student.toString() !== studentId.toString()) {
    throw new ApiError(403, 'This examination information belongs to another student.');
  }
  if (examInformation.quiz.toString() !== quizId.toString()) {
    throw new ApiError(400, 'This examination information belongs to another quiz.');
  }

  return examInformation;
}

export const getMyExamInformation = asyncHandler(async (req, res) => {
  const examInformation = await ExamInformation.findOne({
    _id: req.params.id,
    student: req.user._id
  });

  if (!examInformation) throw new ApiError(404, 'Examination information not found.');

  res.json({ success: true, data: { examInformation: serializeExamInformation(examInformation) } });
});
