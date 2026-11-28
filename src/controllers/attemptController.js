import Quiz from '../models/Quiz.js';
import Question from '../models/Question.js';
import QuizAttempt from '../models/QuizAttempt.js';
import Result from '../models/Result.js';
import Violation from '../models/Violation.js';
import RegisteredStudent from '../models/RegisteredStudent.js';
import ApiError from '../utils/ApiError.js';
import asyncHandler from '../utils/asyncHandler.js';
import { isTeacher, authorizeTeacher } from '../middleware/auth.js';
import {
  classFieldsMatch,
  studentHasTeacherAuthorization,
  canStudentAccessQuiz,
  canStudentAccessQuizForRoll
} from '../utils/quizAccess.js';
import { shuffleArray } from '../utils/shuffle.js';
import {
  getAvailability,
  sanitizeAttempt,
  serializeAttemptSummary,
  serializeResult
} from '../utils/serializers.js';
import { finalizeAttempt } from '../services/resultService.js';
import { loadVerifiedExamInformation } from './examInformationController.js';

const VIOLATION_TYPES = new Set([
  'tab-switch',
  'window-blur',
  'fullscreen-exit',
  'fullscreen-request-denied',
  'copy-attempt',
  'paste-attempt',
  'other'
]);

async function loadResult(attemptId) {
  const result = await Result.findOne({ attempt: attemptId }).populate('quiz student');
  return result;
}

async function assertTeacherCanViewAttempt(attempt, user) {
  if (user.role === 'admin') return;
  const quiz = await Quiz.findById(attempt.quiz).select('createdBy');
  if (!quiz || quiz.createdBy.toString() !== user._id.toString()) {
    throw new ApiError(403, 'You can only view attempts for quizzes you created.');
  }
}

async function respondWithExistingResult(res, attempt, message, statusCode = 200) {
  const result = await loadResult(attempt._id);
  if (!result) {
    throw new ApiError(409, message);
  }
  return res.status(statusCode).json({
    success: true,
    message,
    data: {
      submitted: true,
      resultId: result._id.toString(),
      result: serializeResult(result, {
        includeAnswers: true,
        includeExplanations: result.showCorrectAnswers
      })
    }
  });
}

export const startAttempt = asyncHandler(async (req, res) => {
  const quizId = req.params.quizId || req.params.id;
  const quiz = await Quiz.findById(quizId);
  if (!quiz || !quiz.isPublished) throw new ApiError(404, 'Quiz not found');

  if (!classFieldsMatch(req.user, quiz)) {
    throw new ApiError(403, 'This quiz is not available for your class information.');
  }

  const authorized = await canStudentAccessQuiz(req.user, quiz);
  if (!authorized) {
    throw new ApiError(403, 'Access Denied! Your roll number is not authorized for this quiz. Please contact your teacher.');
  }

  const availability = getAvailability(quiz);
  if (availability === 'upcoming') {
    throw new ApiError(403, `This quiz opens on ${new Date(quiz.startTime).toLocaleString()}.`);
  }
  if (availability === 'ended') {
    throw new ApiError(403, 'This quiz is no longer accepting attempts.');
  }

  const now = new Date();
  const existing = await QuizAttempt.findOne({
    student: req.user._id,
    quiz: quiz._id,
    status: 'in-progress'
  });

  if (existing) {
    if (new Date(existing.endsAt) <= now) {
      await finalizeAttempt({ attemptId: existing._id, autoSubmitted: true });
      return respondWithExistingResult(res, existing, 'Time expired. Your attempt was submitted automatically.');
    }
    return res.json({
      success: true,
      message: 'Resuming your existing attempt.',
      data: { resumed: true, attempt: sanitizeAttempt(existing) }
    });
  }

  const attemptsUsed = await QuizAttempt.countDocuments({
    student: req.user._id,
    quiz: quiz._id,
    status: { $nin: ['in-progress', 'reset'] }
  });

  if (attemptsUsed >= quiz.attemptsAllowed) {
    throw new ApiError(403, 'You have already submitted this quiz. Only one attempt is allowed.');
  }

  const maxAttempt = await QuizAttempt.findOne({
    student: req.user._id,
    quiz: quiz._id
  })
    .sort({ attemptNumber: -1 })
    .select('attemptNumber')
    .lean();

  const attemptNumber = (maxAttempt?.attemptNumber || 0) + 1;

  const registrationNumber = req.user.rollNumber || req.user.studentId;
  if (registrationNumber) {
    const duplicateRegistrationAttempt = await QuizAttempt.findOne({
      quiz: quiz._id,
      rollNumber: registrationNumber,
      student: { $ne: req.user._id }
    });
    if (duplicateRegistrationAttempt) {
      throw new ApiError(403, 'An attempt for this quiz already exists for your registration number.');
    }
  }

  if (!req.body?.examInfoId) {
    throw new ApiError(400, 'Examination information is required to start this quiz.');
  }

  const examInformation = await loadVerifiedExamInformation({
    examInfoId: req.body.examInfoId,
    studentId: req.user._id,
    quizId: quiz._id
  });

  const authorizedForAttempt = await canStudentAccessQuiz(req.user, quiz);
  const authorizedForExamRoll = await canStudentAccessQuizForRoll(examInformation.rollNumber, quiz);
  if (!authorizedForAttempt || !authorizedForExamRoll) {
    throw new ApiError(403, 'Access Denied! Your roll number is not authorized for this quiz. Please contact your teacher.');
  }

  const questions = await Question.find({ quiz: quiz._id }).sort({ order: 1, createdAt: 1 });
  if (questions.length === 0) {
    throw new ApiError(400, 'This quiz has no questions yet.');
  }

  const ordered = quiz.shuffleQuestions ? shuffleArray(questions) : questions;
  const questionSet = ordered.map((question) => {
    const indices = question.options.map((_option, index) => index);
    return {
      question: question._id,
      text: question.text,
      options: question.options.map((option) => option.text),
      correctOptionIndex: question.correctOptionIndex,
      explanation: question.explanation,
      optionOrder: quiz.shuffleOptions ? shuffleArray(indices) : indices
    };
  });

  const endsAt = new Date(now.getTime() + quiz.durationMinutes * 60 * 1000);

  let attempt;
  try {
    attempt = await QuizAttempt.create({
      examInformation: examInformation._id,
      studentName: examInformation.fullName,
      rollNumber: examInformation.rollNumber,
      university: quiz.university,
      department: examInformation.department,
      class: quiz.class,
      semester: quiz.semester,
      section: quiz.section,
      subjectName: examInformation.subjectName,
      subjectCode: examInformation.subjectCode,
      examTitle: examInformation.examTitle,
      student: req.user._id,
      quiz: quiz._id,
      status: 'in-progress',
      startedAt: now,
      endsAt,
      questionSet,
      totalMarks: quiz.totalMarks,
      passingMarks: quiz.passingMarks,
      negativeMarkValue: quiz.negativeMarking ? quiz.negativeMarkValue : 0,
      showCorrectAnswers: quiz.showCorrectAnswers,
      maxViolations: quiz.maxViolations,
      quizSnapshot: {
        title: quiz.title,
        subject: quiz.subject,
        subjectName: quiz.subjectName || quiz.subject,
        subjectCode: examInformation.subjectCode,
        description: quiz.description,
        durationMinutes: quiz.durationMinutes,
        instructions: quiz.instructions
      },
      attemptNumber,
      ipAddress: req.ip,
      userAgent: req.get('user-agent')
    });
  } catch (error) {
    if (error.code === 11000) {
      const inProgress = await QuizAttempt.findOne({
        student: req.user._id,
        quiz: quiz._id,
        status: 'in-progress'
      });
      if (inProgress) {
        return res.json({
          success: true,
          message: 'Resuming your existing attempt.',
          data: { resumed: true, attempt: sanitizeAttempt(inProgress) }
        });
      }
    }
    throw error;
  }

  try {
    examInformation.attempt = attempt._id;
    await examInformation.save();
  } catch (error) {
    throw error;
  }

  res.status(201).json({
    success: true,
    message: 'Attempt started. Good luck!',
    data: { resumed: false, attempt: sanitizeAttempt(attempt) }
  });
});

export const getAttempt = asyncHandler(async (req, res) => {
  const attempt = await QuizAttempt.findById(req.params.id);
  if (!attempt) throw new ApiError(404, 'Attempt not found');

  const isOwner = attempt.student.toString() === req.user._id.toString();
  if (!isOwner) {
    if (!isTeacher(req.user)) throw new ApiError(403, 'You cannot access this attempt.');
    await assertTeacherCanViewAttempt(attempt, req.user);
  }

  if (attempt.status !== 'in-progress') {
    return respondWithExistingResult(res, attempt, 'This attempt has already been submitted.', 409);
  }

  if (new Date(attempt.endsAt) <= new Date()) {
    await finalizeAttempt({ attemptId: attempt._id, autoSubmitted: true });
    return respondWithExistingResult(res, attempt, 'Time expired. Your attempt was submitted automatically.', 409);
  }

  return res.json({
    success: true,
    data: { attempt: sanitizeAttempt(attempt) }
  });
});

export const saveAnswer = asyncHandler(async (req, res) => {
  const attempt = await QuizAttempt.findById(req.params.id);
  if (!attempt) throw new ApiError(404, 'Attempt not found');
  if (attempt.student.toString() !== req.user._id.toString()) {
    throw new ApiError(403, 'You cannot modify this attempt.');
  }

  if (attempt.status !== 'in-progress') {
    return respondWithExistingResult(res, attempt, 'This attempt has already been submitted.', 409);
  }

  if (new Date(attempt.endsAt) <= new Date()) {
    await finalizeAttempt({ attemptId: attempt._id, autoSubmitted: true });
    return respondWithExistingResult(res, attempt, 'Time expired. Your attempt was submitted automatically.', 409);
  }

  const { questionId, selectedOptionIndex, currentQuestionIndex } = req.body;
  const target = attempt.questionSet.find((question) => question.question.toString() === questionId);
  if (!target) throw new ApiError(400, 'Question does not belong to this attempt.');

  if (selectedOptionIndex !== null && selectedOptionIndex !== undefined) {
    const index = Number(selectedOptionIndex);
    if (!Number.isInteger(index) || index < 0 || index >= target.options.length) {
      throw new ApiError(422, 'Invalid answer option.');
    }
  }

  const normalizedIndex =
    selectedOptionIndex === null || selectedOptionIndex === undefined
      ? null
      : Number(selectedOptionIndex);

  const existingAnswer = attempt.answers.find(
    (answer) => answer.question.toString() === questionId
  );

  if (existingAnswer) {
    existingAnswer.selectedOptionIndex = normalizedIndex;
    existingAnswer.answeredAt = new Date();
  } else {
    attempt.answers.push({
      question: questionId,
      selectedOptionIndex: normalizedIndex,
      answeredAt: new Date()
    });
  }

  if (Number.isInteger(Number(currentQuestionIndex))) {
    const index = Number(currentQuestionIndex);
    if (index >= 0 && index < attempt.questionSet.length) {
      attempt.currentQuestionIndex = index;
    }
  }

  attempt.lastSavedAt = new Date();
  await attempt.save();

  const answeredCount = attempt.answers.filter(
    (answer) => answer.selectedOptionIndex !== null && answer.selectedOptionIndex !== undefined
  ).length;

  res.json({
    success: true,
    message: 'Answer saved.',
    data: {
      questionId,
      selectedOptionIndex: normalizedIndex,
      answeredCount,
      savedAt: attempt.lastSavedAt
    }
  });
});

export const submitAttempt = asyncHandler(async (req, res) => {
  const attempt = await QuizAttempt.findById(req.params.id);
  if (!attempt) throw new ApiError(404, 'Attempt not found');
  if (attempt.student.toString() !== req.user._id.toString()) {
    throw new ApiError(403, 'You cannot submit this attempt.');
  }

  const quiz = await Quiz.findById(attempt.quiz);
  if (!quiz) throw new ApiError(404, 'Quiz not found');
  if (req.user.role === 'student') {
    const allowed = await canStudentAccessQuiz(req.user, quiz);
    if (!allowed) throw new ApiError(403, 'You are not authorized to submit this quiz.');
  }

  const autoSubmitted =
    Boolean(req.body.autoSubmitted) || new Date(attempt.endsAt).getTime() <= Date.now();

  const { result, alreadySubmitted } = await finalizeAttempt({
    attemptId: attempt._id,
    autoSubmitted
  });

  const populated = await Result.findById(result._id).populate('quiz student');

  res.json({
    success: true,
    message: alreadySubmitted
      ? 'This attempt was already submitted.'
      : autoSubmitted
        ? 'Time or violation limit reached. Your quiz was submitted automatically.'
        : 'Quiz submitted successfully.',
    data: {
      result: serializeResult(populated, {
        includeAnswers: true,
        includeExplanations: populated.showCorrectAnswers
      }),
      alreadySubmitted
    }
  });
});

export const recordViolation = asyncHandler(async (req, res) => {
  const attempt = await QuizAttempt.findById(req.params.id);
  if (!attempt) throw new ApiError(404, 'Attempt not found');
  if (attempt.student.toString() !== req.user._id.toString()) {
    throw new ApiError(403, 'You cannot report violations for this attempt.');
  }

  if (attempt.status !== 'in-progress') {
    const result = await loadResult(attempt._id);
    return res.status(409).json({
      success: false,
      message: 'This attempt has already been submitted.',
      data: {
        submitted: true,
        resultId: result ? result._id.toString() : null,
        violationsCount: attempt.violationsCount,
        maxViolations: attempt.maxViolations
      }
    });
  }

  if (new Date(attempt.endsAt) <= new Date()) {
    await finalizeAttempt({ attemptId: attempt._id, autoSubmitted: true });
    const result = await loadResult(attempt._id);
    return res.json({
      success: true,
      message: 'Time expired. Your attempt was submitted automatically.',
      data: {
        submitted: true,
        autoSubmitted: true,
        resultId: result ? result._id.toString() : null,
        violationsCount: attempt.violationsCount,
        maxViolations: attempt.maxViolations
      }
    });
  }

  const requestedType = req.body.type;
  const type = VIOLATION_TYPES.has(requestedType) ? requestedType : 'other';

  const updated = await QuizAttempt.findOneAndUpdate(
    { _id: attempt._id, status: 'in-progress' },
    { $inc: { violationsCount: 1 }, $set: { lastSavedAt: new Date() } },
    { new: true }
  );

  if (!updated) {
    const result = await loadResult(attempt._id);
    return res.status(409).json({
      success: false,
      message: 'This attempt has already been submitted.',
      data: {
        submitted: true,
        resultId: result ? result._id.toString() : null,
        violationsCount: attempt.violationsCount,
        maxViolations: attempt.maxViolations
      }
    });
  }

  await Violation.create({
    attempt: attempt._id,
    student: attempt.student,
    quiz: attempt.quiz,
    type,
    details: req.body.details || '',
    userAgent: req.get('user-agent'),
    ipAddress: req.ip,
    timestamp: new Date()
  });

  const limitReached = updated.maxViolations > 0 && updated.violationsCount >= updated.maxViolations;

  if (limitReached) {
    await finalizeAttempt({ attemptId: updated._id, autoSubmitted: true });
    const result = await loadResult(updated._id);
    return res.json({
      success: true,
      message: 'Violation limit reached. Your quiz was submitted automatically.',
      data: {
        submitted: true,
        autoSubmitted: true,
        resultId: result ? result._id.toString() : null,
        violationsCount: updated.violationsCount,
        maxViolations: updated.maxViolations,
        violationType: type
      }
    });
  }

  return res.status(201).json({
    success: true,
    message: 'Violation recorded.',
    data: {
      submitted: false,
      autoSubmitted: false,
      violationsCount: updated.violationsCount,
      maxViolations: updated.maxViolations,
      remaining: updated.maxViolations > 0 ? Math.max(0, updated.maxViolations - updated.violationsCount) : null,
      violationType: type
    }
  });
});

export const getMyAttempts = asyncHandler(async (req, res) => {
  const attempts = await QuizAttempt.find({ student: req.user._id })
    .populate('quiz', 'title subject subjectName subjectCode totalMarks passingMarks showCorrectAnswers')
    .sort({ createdAt: -1 });

  const results = await Result.find({ student: req.user._id }).select(
    'attempt score totalMarks percentage passed submittedAt'
  );
  const resultMap = new Map(results.map((result) => [result.attempt.toString(), result]));

  const summaries = attempts.map((attempt) => {
    const plain = attempt.toObject();
    const result = resultMap.get(attempt._id.toString());
    plain.result = result ? result.toObject() : null;
    return serializeAttemptSummary(plain);
  });

  res.json({ success: true, data: { attempts: summaries } });
});

export const listAllAttempts = asyncHandler(async (req, res) => {
  const { quiz, status, page = 1, limit = 25 } = req.query;
  const pageNumber = Math.max(1, Number(page));
  const limitNumber = Math.min(100, Math.max(1, Number(limit)));

  const query = {};
  if (quiz) query.quiz = quiz;
  if (status && status !== 'all') query.status = status;

  if (req.user.role !== 'admin') {
    const ownedQuizIds = await Quiz.find({ createdBy: req.user._id }).distinct('_id');
    if (quiz && !ownedQuizIds.some((id) => id.toString() === quiz.toString())) {
      throw new ApiError(403, 'You can only view attempts for quizzes you created.');
    }
    query.quiz = quiz || { $in: ownedQuizIds };
  }

  const [attempts, total] = await Promise.all([
    QuizAttempt.find(query)
      .populate('student', 'name email studentId rollNumber department')
      .populate('quiz', 'title subject subjectName subjectCode totalMarks passingMarks')
      .sort({ createdAt: -1 })
      .skip((pageNumber - 1) * limitNumber)
      .limit(limitNumber),
    QuizAttempt.countDocuments(query)
  ]);

  const results = await Result.find({ attempt: { $in: attempts.map((attempt) => attempt._id) } }).select(
    'attempt score totalMarks percentage passed submittedAt'
  );
  const resultMap = new Map(results.map((result) => [result.attempt.toString(), result]));

  const summaries = attempts.map((attempt) => {
    const plain = attempt.toObject();
    const result = resultMap.get(attempt._id.toString());
    plain.result = result ? result.toObject() : null;
    return serializeAttemptSummary(plain);
  });

  res.json({
    success: true,
    data: {
      attempts: summaries,
      pagination: {
        total,
        page: pageNumber,
        pages: Math.ceil(total / limitNumber) || 1,
        limit: limitNumber
      }
    }
  });
});

export const getAttemptViolations = asyncHandler(async (req, res) => {
  const attempt = await QuizAttempt.findById(req.params.id);
  if (!attempt) throw new ApiError(404, 'Attempt not found');

  if (!isTeacher(req.user) && attempt.student.toString() !== req.user._id.toString()) {
    throw new ApiError(403, 'You cannot view these violations.');
  }
  if (isTeacher(req.user) && attempt.student.toString() !== req.user._id.toString()) {
    await assertTeacherCanViewAttempt(attempt, req.user);
  }

  const violations = await Violation.find({ attempt: attempt._id }).sort({ timestamp: 1 });

  res.json({
    success: true,
    data: {
      violations,
      violationsCount: attempt.violationsCount,
      maxViolations: attempt.maxViolations
    }
  });
});

export const resetAttempt = asyncHandler(async (req, res) => {
  const { attemptId } = req.params;
  const attempt = await QuizAttempt.findById(attemptId);
  if (!attempt) throw new ApiError(404, 'Attempt not found');

  const quiz = await Quiz.findById(attempt.quiz);
  if (!quiz) throw new ApiError(404, 'Quiz not found');
  if (req.user.role !== 'admin') {
    const creatorId = quiz.createdBy?._id || quiz.createdBy;
    if (!creatorId || creatorId.toString() !== req.user._id.toString()) {
      throw new ApiError(403, 'You can only reset attempts for quizzes you created.');
    }
  }

  // Mark the attempt as reset instead of deleting, preserving history
  attempt.status = 'reset';
  attempt.resetAt = new Date();
  attempt.resetBy = req.user._id;
  attempt.resetCount = (attempt.resetCount || 0) + 1;
  await attempt.save();

  const maxAttemptNumber = await QuizAttempt.findOne({
    student: attempt.student,
    quiz: attempt.quiz
  })
    .sort({ attemptNumber: -1 })
    .select('attemptNumber')
    .lean();

  res.json({
    success: true,
    message: 'Attempt reset successfully. The student can attempt this quiz again.',
    data: {
      attemptId: attempt._id.toString(),
      studentId: attempt.student.toString(),
      quizId: attempt.quiz.toString(),
      resetBy: req.user._id.toString(),
      resetAt: attempt.resetAt,
      nextAttemptNumber: (maxAttemptNumber?.attemptNumber || 0) + 1
    }
  });
});
