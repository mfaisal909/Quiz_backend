import fs from 'fs';
import fsp from 'fs/promises';
import path from 'path';
import XLSX from 'xlsx';
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';
import Quiz from '../models/Quiz.js';
import User from '../models/User.js';
import Question from '../models/Question.js';
import QuestionExtraction from '../models/QuestionExtraction.js';
import QuizAttempt from '../models/QuizAttempt.js';
import ExamInformation from '../models/ExamInformation.js';
import Result from '../models/Result.js';
import Violation from '../models/Violation.js';
import RegisteredStudent from '../models/RegisteredStudent.js';
import ApiError from '../utils/ApiError.js';
import asyncHandler from '../utils/asyncHandler.js';
import { isTeacher, TEACHER_ROLES } from '../middleware/auth.js';
import { pdfDir } from '../middleware/upload.js';
import { getAvailability, serializeQuiz } from '../utils/serializers.js';
import {
  canonicalAcademicValue,
  classFieldsMatch,
  canStudentAccessQuiz,
  canStudentAccessQuizForRoll,
  studentHasTeacherAuthorization
} from '../utils/quizAccess.js';
import { normalizeRollNumber } from '../utils/pdfStudentList.js';
import { validateRollNumberRange, parseRollNumberRange, studentMatchesRollNumberRange } from '../utils/rollNumberRange.js';

function escapeRegex(value = '') {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function exactRegex(value = '') {
  return new RegExp(`^${escapeRegex(String(value).trim())}$`, 'i');
}

function academicRegex(value = '') {
  const normalized = canonicalAcademicValue(value);
  const pattern = escapeRegex(normalized).replace(/ /g, '\\s+');
  return new RegExp(`^${pattern}$`, 'i');
}

function studentAcademicFilter(user) {
  const filter = {};
  const university = String(user?.university || '').trim();
  const department = String(user?.department || '').trim();
  if (university) filter.university = academicRegex(university);
  if (department) filter.department = academicRegex(department);
  return filter;
}

const STUDENT_ACADEMIC_FIELDS = ['university', 'department', 'class', 'semester', 'section'];

function missingStudentAcademicFields(user) {
  return STUDENT_ACADEMIC_FIELDS.filter((field) => !canonicalAcademicValue(user?.[field]));
}

function academicMeta(missingFields, eligibleQuizCount = 0) {
  if (missingFields.length > 0) {
    return {
      profileComplete: false,
      reason: 'incomplete-profile',
      missingFields,
      eligibleQuizCount: 0
    };
  }
  return {
    profileComplete: true,
    reason: eligibleQuizCount > 0 ? 'ok' : 'no-eligible-quizzes',
    eligibleQuizCount
  };
}

function matchesAcademicValue(value, expected) {
  return canonicalAcademicValue(value) === canonicalAcademicValue(expected);
}

async function resolveTeacherIds(value = '') {
  const teacher = String(value).trim();
  if (!teacher) return [];
  const query = /^[a-f\d]{24}$/i.test(teacher)
    ? { _id: teacher, role: { $in: TEACHER_ROLES } }
    : { name: exactRegex(teacher), role: { $in: TEACHER_ROLES } };
  const teachers = await User.find(query).select('_id').lean();
  return teachers.map((item) => item._id);
}

function parseQuizPayload(body) {
  const fields = [
    'title',
    'description',
    'subject',
    'subjectName',
    'subjectCode',
    'university',
    'department',
    'class',
    'semester',
    'section',
    'durationMinutes',
    'totalMarks',
    'passingMarks',
    'negativeMarking',
    'negativeMarkValue',
    'startTime',
    'endTime',
    'shuffleQuestions',
    'shuffleOptions',
    'maxViolations',
    'attemptsAllowed',
    'showCorrectAnswers',
    'instructions',
    'rollNumberStart',
    'rollNumberEnd'
  ];

  const payload = {};
  fields.forEach((field) => {
    if (body[field] !== undefined) payload[field] = body[field];
  });

  if (!payload.negativeMarking) payload.negativeMarkValue = 0;
  return payload;
}

function applyRollNumberRange(payload, existingQuiz = null) {
  const hasStart = payload.rollNumberStart !== undefined;
  const hasEnd = payload.rollNumberEnd !== undefined;
  if (!hasStart && !hasEnd && !existingQuiz?.rollNumberStart && !existingQuiz?.rollNumberEnd) {
    return;
  }

  const start = hasStart ? payload.rollNumberStart : existingQuiz?.rollNumberStart;
  const end = hasEnd ? payload.rollNumberEnd : existingQuiz?.rollNumberEnd;

  if (start === undefined && end === undefined) return;
  if (!String(start || '').trim() && !String(end || '').trim()) {
    payload.rollNumberStart = null;
    payload.rollNumberEnd = null;
    payload.rollNumberPrefix = null;
    payload.rollNumberStartSuffix = null;
    payload.rollNumberEndSuffix = null;
    return;
  }
  if (!String(start || '').trim() || !String(end || '').trim()) {
    throw new ApiError(400, 'Both starting and ending roll numbers are required.');
  }

  const validation = validateRollNumberRange(start, end);
  if (!validation.valid) throw new ApiError(400, validation.message);

  payload.rollNumberStart = String(start).trim().toUpperCase();
  payload.rollNumberEnd = String(end).trim().toUpperCase();
  payload.rollNumberPrefix = validation.prefix;
  payload.rollNumberStartSuffix = validation.startSuffix;
  payload.rollNumberEndSuffix = validation.endSuffix;
}

export function assertOwnership(quiz, user) {
  const creatorId = quiz.createdBy?._id || quiz.createdBy;
  if (!creatorId || creatorId.toString() !== user._id.toString()) {
    throw new ApiError(403, 'You can only manage quizzes that you created.');
  }
}

function assertExtractionValidated(quiz) {
  if (quiz.extractionStatus === 'processing') {
    throw new ApiError(
      409,
      'Question extraction is still running. Wait for it to finish before publishing.'
    );
  }

  if (quiz.extractionStatus === 'ready' && !quiz.extractionValidated) {
    throw new ApiError(
      400,
      'Review and validate the extracted questions before publishing this quiz.'
    );
  }
}

function assertAcademicFieldsComplete(quiz) {
  const missing = [];
  if (!quiz.university) missing.push('University');
  if (!quiz.department) missing.push('Department');
  if (!quiz.class) missing.push('Academic year / class');
  if (!quiz.semester) missing.push('Semester');
  if (!quiz.section) missing.push('Section');
  if (!quiz.subjectName) missing.push('Subject name');
  if (missing.length > 0) {
    throw new ApiError(400, `Cannot publish: ${missing.join(', ')} are required.`);
  }
}

function assertStudentListConfirmed(quiz) {
  if (quiz.studentListExtractionStatus === 'confirmed') return;
  if (quiz.rollNumberStart && quiz.rollNumberEnd) return;
  throw new ApiError(
    400,
    'Cannot publish: Upload and confirm the student list PDF or configure a roll number range before publishing this quiz.'
  );
}

async function getStudentQuizMeta(studentId, quizIds, studentRollNumber) {
  if (quizIds.length === 0) return new Map();

  const [attempts, results, authorizedQuizIds] = await Promise.all([
    QuizAttempt.find({ student: studentId, quiz: { $in: quizIds } })
      .select('_id quiz status endsAt')
      .lean(),
    Result.find({ student: studentId, quiz: { $in: quizIds } })
      .select('_id quiz attempt percentage score passed submittedAt')
      .sort({ submittedAt: 1 })
      .lean(),
    studentRollNumber
      ? RegisteredStudent.find({
          rollNumber: studentRollNumber,
          quiz: { $in: quizIds },
          isActive: true
        }).distinct('quiz').lean()
      : []
  ]);

  const authorizedSet = new Set(authorizedQuizIds.map((id) => id.toString()));

  const map = new Map();
  quizIds.forEach((id) => {
    map.set(id.toString(), {
      attemptsUsed: 0,
      inProgressAttemptId: null,
      inProgressEndsAt: null,
      results: [],
      isAuthorized: authorizedSet.has(id.toString())
    });
  });

  attempts.forEach((attempt) => {
    const item = map.get(attempt.quiz.toString());
    if (!item) return;
    if (attempt.status === 'in-progress') {
      item.inProgressAttemptId = attempt._id.toString();
      item.inProgressEndsAt = attempt.endsAt;
    }
  });

  results.forEach((result) => {
    const item = map.get(result.quiz.toString());
    if (!item) return;
    item.attemptsUsed += 1;
    item.results.push({
      id: result._id.toString(),
      attemptId: result.attempt.toString(),
      score: result.score,
      percentage: result.percentage,
      passed: result.passed,
      submittedAt: result.submittedAt
    });
  });

  return map;
}

function studentExtras(meta) {
  if (!meta) {
    return {
      attemptsUsed: 0,
      attemptsRemaining: 0,
      inProgressAttemptId: null,
      bestResultId: null,
      bestPercentage: null,
      isAuthorized: false
    };
  }
  const best = meta.results.reduce(
    (winner, result) => (!winner || result.percentage > winner.percentage ? result : winner),
    null
  );
  return {
    attemptsUsed: meta.attemptsUsed,
    attemptsRemaining: Math.max(0, (meta.attemptsAllowed || 0) - meta.attemptsUsed),
    inProgressAttemptId: meta.inProgressAttemptId,
    inProgressEndsAt: meta.inProgressEndsAt,
    bestResultId: best ? best.id : null,
    bestPercentage: best ? best.percentage : null,
    results: meta.results,
    isAuthorized: meta.isAuthorized
  };
}

async function sendQuizList(req, res, { availableOnly = false } = {}) {
  const { search = '', subject = '', status = '', university = '', department = '', semester = '', section = '', page = 1, limit = 50 } = req.query;
  const pageNumber = Math.max(1, Number(page));
  const limitNumber = Math.min(100, Math.max(1, Number(limit)));
  const now = new Date();

  const query = {};
  if (req.user.role === 'student') {
    query.isPublished = true;
    if (req.user.university) query.university = new RegExp(`^${escapeRegex(String(req.user.university).trim())}$`, 'i');
    if (req.user.department) query.department = new RegExp(`^${escapeRegex(String(req.user.department).trim())}$`, 'i');
    if (req.user.class) query.class = new RegExp(`^${escapeRegex(String(req.user.class).trim())}$`, 'i');
    if (req.user.semester) query.semester = new RegExp(`^${escapeRegex(String(req.user.semester).trim())}$`, 'i');
    if (req.user.section) query.section = new RegExp(`^${escapeRegex(String(req.user.section).trim())}$`, 'i');
    if (req.user.subjectName) query.subjectName = new RegExp(`^${escapeRegex(String(req.user.subjectName).trim())}$`, 'i');

    const normalizedRoll = normalizeRollNumber(req.user.rollNumber || '');
    if (normalizedRoll) {
      const authRecords = await RegisteredStudent.find({
        rollNumber: normalizedRoll,
        isActive: true
      })
        .select('quiz createdBy')
        .lean();
      const authorizedQuizIds = authRecords.filter((record) => record.quiz).map((record) => record.quiz);
      const authorizedTeacherIds = authRecords.filter((record) => !record.quiz).map((record) => record.createdBy);
      const authConditions = [];
      if (authorizedQuizIds.length > 0) authConditions.push({ _id: { $in: authorizedQuizIds } });
      if (authorizedTeacherIds.length > 0) authConditions.push({ createdBy: { $in: authorizedTeacherIds } });

      const parsedStudentRoll = parseRollNumberRange(normalizedRoll);
      if (parsedStudentRoll) {
        authConditions.push({
          rollNumberPrefix: parsedStudentRoll.prefix,
          rollNumberStartSuffix: { $lte: parsedStudentRoll.suffix },
          rollNumberEndSuffix: { $gte: parsedStudentRoll.suffix }
        });
      }

      if (authConditions.length === 0) {
        query._id = { $in: [] };
      } else {
        query.$and = (query.$and || []).concat({ $or: authConditions });
      }
    } else {
      query._id = { $in: [] };
    }
  } else if (req.user.role !== 'admin') {
    query.createdBy = req.user._id;
  }

  if (university) query.university = new RegExp(`^${escapeRegex(String(university).trim())}$`, 'i');
  if (department) query.department = new RegExp(`^${escapeRegex(String(department).trim())}$`, 'i');
  if (semester) query.semester = new RegExp(`^${escapeRegex(String(semester).trim())}$`, 'i');
  if (section) query.section = new RegExp(`^${escapeRegex(String(section).trim())}$`, 'i');

  if (availableOnly) {
    query.endTime = { $gte: now };
  }

  if (search) {
    const regex = new RegExp(escapeRegex(search), 'i');
    query.$or = [
      { title: regex },
      { subject: regex },
      { subjectName: regex },
      { subjectCode: regex },
      { description: regex }
    ];
  }
  if (subject) {
    const subjectRegex = new RegExp(`^${escapeRegex(subject)}$`, 'i');
    const subjectCondition = { $or: [{ subject: subjectRegex }, { subjectName: subjectRegex }, { subjectCode: subjectRegex }] };
    query.$and = (query.$and || []).concat(subjectCondition);
  }

  if (status === 'active') {
    query.isPublished = true;
    query.startTime = { $lte: now };
    query.endTime = { $gte: now };
  } else if (status === 'upcoming') {
    query.isPublished = true;
    query.startTime = { $gt: now };
  } else if (status === 'ended' && availableOnly) {
    query.endTime = { $gte: now, $lt: now };
  } else if (status === 'ended') {
    query.isPublished = true;
    query.endTime = { $lt: now };
  } else if (status === 'draft' && isTeacher(req.user)) {
    query.isPublished = false;
  }

  const [quizzes, total] = await Promise.all([
    Quiz.find(query)
      .populate('createdBy', 'name subjectName subjectCode')
      .sort({ createdAt: -1 })
      .skip((pageNumber - 1) * limitNumber)
      .limit(limitNumber),
    Quiz.countDocuments(query)
  ]);

  const quizIds = quizzes.map((quiz) => quiz._id);
  let metaMap = new Map();
  let attemptCountMap = new Map();
  let submissionsMap = new Map();

  if (req.user.role === 'student') {
    metaMap = await getStudentQuizMeta(req.user._id, quizIds, req.user.rollNumber);
  } else {
    const [attemptGroups, resultGroups] = await Promise.all([
      QuizAttempt.aggregate([
        { $match: { quiz: { $in: quizIds } } },
        { $group: { _id: '$quiz', attempts: { $sum: 1 } } }
      ]),
      Result.aggregate([
        { $match: { quiz: { $in: quizIds } } },
        { $group: { _id: '$quiz', submissions: { $sum: 1 } } }
      ])
    ]);
    attemptCountMap = new Map(attemptGroups.map((item) => [item._id.toString(), item.attempts]));
    submissionsMap = new Map(resultGroups.map((item) => [item._id.toString(), item.submissions]));
  }

   const serialized = quizzes.map((quiz) => {
     const base = serializeQuiz(quiz, {});
     if (req.user.role === 'student') {
       const meta = metaMap.get(quiz._id.toString()) || {};
       if (quiz.rollNumberStart && quiz.rollNumberEnd) {
         meta.isAuthorized = studentMatchesRollNumberRange(req.user.rollNumber, quiz);
       }
       return {
         ...base,
         ...studentExtras({ ...meta, attemptsAllowed: quiz.attemptsAllowed })
       };
     }
    return {
      ...base,
      isOwner: quiz.createdBy?._id?.toString() === req.user._id.toString(),
      attemptsCount: attemptCountMap.get(quiz._id.toString()) || 0,
      submissionsCount: submissionsMap.get(quiz._id.toString()) || 0
    };
  });

  res.json({
    success: true,
    data: {
      quizzes: serialized,
      pagination: {
        total,
        page: pageNumber,
        pages: Math.ceil(total / limitNumber) || 1,
        limit: limitNumber
      }
    }
  });
}

export const listQuizzes = asyncHandler((req, res) => sendQuizList(req, res));
export const listAvailableQuizzes = asyncHandler((req, res) =>
  sendQuizList(req, res, { availableOnly: true })
);

export const listStudentSubjects = asyncHandler(async (req, res) => {
  if (req.user.role !== 'student') {
    throw new ApiError(403, 'Only students can list subjects.');
  }

  const match = { isPublished: true };
  if (req.user.university) match.university = new RegExp(`^${escapeRegex(String(req.user.university).trim())}$`, 'i');
  if (req.user.department) match.department = new RegExp(`^${escapeRegex(String(req.user.department).trim())}$`, 'i');
  if (req.user.class) match.class = new RegExp(`^${escapeRegex(String(req.user.class).trim())}$`, 'i');
  if (req.user.semester) match.semester = new RegExp(`^${escapeRegex(String(req.user.semester).trim())}$`, 'i');
  if (req.user.section) match.section = new RegExp(`^${escapeRegex(String(req.user.section).trim())}$`, 'i');
  if (req.user.subjectName) match.subjectName = new RegExp(`^${escapeRegex(String(req.user.subjectName).trim())}$`, 'i');

  const normalizedRoll = normalizeRollNumber(req.user.rollNumber || '');
  if (normalizedRoll) {
    const authRecords = await RegisteredStudent.find({ rollNumber: normalizedRoll, isActive: true }).select('quiz createdBy').lean();
    const authorizedQuizIds = authRecords.filter((record) => record.quiz).map((record) => record.quiz);
    const authorizedTeacherIds = authRecords.filter((record) => !record.quiz).map((record) => record.createdBy);
    const authConditions = [];
    if (authorizedQuizIds.length > 0) authConditions.push({ _id: { $in: authorizedQuizIds } });
    if (authorizedTeacherIds.length > 0) authConditions.push({ createdBy: { $in: authorizedTeacherIds } });

    const parsedStudentRoll = parseRollNumberRange(normalizedRoll);
    if (parsedStudentRoll) {
      authConditions.push({
        rollNumberPrefix: parsedStudentRoll.prefix,
        rollNumberStartSuffix: { $lte: parsedStudentRoll.suffix },
        rollNumberEndSuffix: { $gte: parsedStudentRoll.suffix }
      });
    }

    if (authConditions.length === 0) {
      match._id = { $in: [] };
    } else {
      match.$or = authConditions;
    }
  } else {
    match._id = { $in: [] };
  }

  const subjects = await Quiz.aggregate([
    { $match: match },
    {
      $group: {
        _id: { subjectName: '$subjectName', subjectCode: '$subjectCode' }
      }
    },
    { $sort: { '_id.subjectName': 1 } }
  ]);

  res.json({
    success: true,
    data: {
      subjects: subjects.map((item) => ({
        subjectName: item._id.subjectName || item._id.subjectCode || 'Subject',
        subjectCode: item._id.subjectCode || null
      }))
    }
  });
});

export const getStudentSearchOptions = asyncHandler(async (req, res) => {
  if (req.user.role !== 'student') {
    throw new ApiError(403, 'Only students can access quiz search options.');
  }

  const emptyData = { semesters: [], sections: [], subjects: [], teachers: [] };
  const missingFields = missingStudentAcademicFields(req.user);
  if (missingFields.length > 0) {
    return res.json({ success: true, data: emptyData, meta: academicMeta(missingFields) });
  }

  const academicFilter = studentAcademicFilter(req.user);
  let publishedQuizzes;
  try {
    publishedQuizzes = await Quiz.find({
      isPublished: true,
      ...academicFilter
    })
    .populate('createdBy', 'name subjectName subjectCode')
    .select('isPublished university department class semester section subject subjectName subjectCode createdBy rollNumberStart rollNumberEnd')
    .lean();
  } catch (error) {
    console.error('[student search options] Quiz query error:', error.message);
    publishedQuizzes = [];
  }

  const studentRoll = req.user.rollNumber || req.user.studentId || '';
  const eligibility = await Promise.all(
    publishedQuizzes.map((quiz) => canStudentAccessQuizForRoll(studentRoll, quiz))
  );
  const quizzes = publishedQuizzes.filter(
    (quiz, index) => classFieldsMatch(req.user, quiz) && eligibility[index]
  );

  const uniqueText = (values) =>
    [...new Set(values.filter((value) => typeof value === 'string' && value.trim()).map((value) => value.trim()))]
      .sort((left, right) => left.localeCompare(right));

  const subjects = new Map();
  quizzes.forEach((quiz) => {
    const name = String(quiz.subjectName || quiz.subject || '').trim();
    if (!name) return;
    const code = String(quiz.subjectCode || '').trim();
    subjects.set(`${name}|${code}`, { subjectName: name, subjectCode: code || null });
  });

  res.json({
    success: true,
    data: {
      semesters: uniqueText(quizzes.map((quiz) => quiz.semester)),
      sections: uniqueText(quizzes.map((quiz) => quiz.section)),
      subjects: [...subjects.values()].sort((left, right) => left.subjectName.localeCompare(right.subjectName)),
      teachers: uniqueText(quizzes.map((quiz) => quiz.createdBy?.name))
    },
    meta: academicMeta([], quizzes.length)
  });
});

export const searchStudentQuizzes = asyncHandler(async (req, res) => {
  if (req.user.role !== 'student') {
    throw new ApiError(403, 'Only students can search for quizzes.');
  }

  const missingFields = missingStudentAcademicFields(req.user);
  if (missingFields.length > 0) {
    return res.json({ success: true, data: { quizzes: [] }, meta: academicMeta(missingFields) });
  }

  const { semester, section, subjectName, teacherName, rollNumber } = req.body;
  const submittedRoll = normalizeRollNumber(rollNumber);
  const accountRoll = normalizeRollNumber(req.user.rollNumber || req.user.studentId || '');
  if (accountRoll && accountRoll !== submittedRoll) {
    throw new ApiError(403, 'Enter the roll number registered to your account.');
  }

  const teacherIds = await resolveTeacherIds(teacherName);
  if (teacherIds.length === 0) {
    return res.json({ success: true, data: { quizzes: [] }, meta: academicMeta([], 0) });
  }

  const academicFilter = studentAcademicFilter(req.user);
  const query = {
    isPublished: true,
    ...academicFilter,
    createdBy: { $in: teacherIds }
  };

  const quizzes = await Quiz.find(query)
    .populate('createdBy', 'name subjectName subjectCode')
    .sort({ createdAt: -1 })
    .limit(100)
    .lean();

  const eligibility = await Promise.all(
    quizzes.map((quiz) => canStudentAccessQuizForRoll(submittedRoll, quiz))
  );
  const allowed = quizzes.filter(
    (quiz, index) =>
      classFieldsMatch(req.user, quiz) &&
      matchesAcademicValue(quiz.semester, semester) &&
      matchesAcademicValue(quiz.section, section) &&
      matchesAcademicValue(quiz.subjectName || quiz.subject, subjectName) &&
      eligibility[index]
  );

  const metaMap = await getStudentQuizMeta(
    req.user._id,
    allowed.map((quiz) => quiz._id),
    submittedRoll
  );

  const serialized = allowed.map((quiz) => {
    const meta = { ...(metaMap.get(quiz._id.toString()) || {}) };
    if (quiz.rollNumberStart && quiz.rollNumberEnd) {
      meta.isAuthorized = studentMatchesRollNumberRange(submittedRoll, quiz);
    }
    return {
      ...serializeQuiz(quiz, {}),
      ...studentExtras({ ...meta, attemptsAllowed: quiz.attemptsAllowed })
    };
  });

  res.json({ success: true, data: { quizzes: serialized }, meta: academicMeta([], serialized.length) });
});

export const getQuiz = asyncHandler(async (req, res) => {
  const quiz = await Quiz.findById(req.params.id).populate('createdBy', 'name email subjectName subjectCode');
  if (!quiz) throw new ApiError(404, 'Quiz not found');

  if (req.user.role === 'student' && !quiz.isPublished) {
    throw new ApiError(404, 'Quiz not found');
  }

  if (req.user.role === 'student') {
    const allowed = await canStudentAccessQuiz(req.user, quiz);
    if (!allowed) throw new ApiError(404, 'Quiz not found');
  }

  const base = serializeQuiz(quiz, {});
  if (req.user.role === 'student') {
    const metaMap = await getStudentQuizMeta(req.user._id, [quiz._id], req.user.rollNumber);
    const meta = metaMap.get(quiz._id.toString());
    return res.json({
      success: true,
      data: {
        quiz: {
          ...base,
          ...studentExtras({ ...meta, attemptsAllowed: quiz.attemptsAllowed })
        }
      }
    });
  }

  return res.json({
    success: true,
    data: {
      quiz: {
        ...base,
        isOwner: quiz.createdBy?._id?.toString() === req.user._id.toString()
      }
    }
  });
});

export const createQuiz = asyncHandler(async (req, res) => {
  const payload = parseQuizPayload(req.body);
  applyRollNumberRange(payload);
  payload.subjectName = payload.subjectName || req.user.subjectName || payload.subject;
  payload.subjectCode = payload.subjectCode || req.user.subjectCode;
  payload.subject = payload.subject || payload.subjectName;
  payload.university = payload.university || req.user.university;
  payload.department = payload.department || req.user.department;
  payload.class = payload.class || req.user.class;
  payload.semester = payload.semester || req.user.semester;
  payload.section = payload.section || req.user.section;

  const quiz = await Quiz.create({
    ...payload,
    createdBy: req.user._id,
    isPublished: false,
    questionsCount: 0
  });

  res.status(201).json({
    success: true,
    message: 'Quiz created. Add questions before publishing.',
    data: { quiz: serializeQuiz(quiz) }
  });
});

export const updateQuiz = asyncHandler(async (req, res) => {
  const quiz = await Quiz.findById(req.params.id);
  if (!quiz) throw new ApiError(404, 'Quiz not found');
  assertOwnership(quiz, req.user);

  const payload = parseQuizPayload(req.body);
  applyRollNumberRange(payload, quiz);
  if (payload.subject && !payload.subjectName) payload.subjectName = payload.subject;
  if (payload.subjectName && !payload.subject) payload.subject = payload.subjectName;
  Object.assign(quiz, payload);

  if (req.body.isPublished !== undefined) {
    if (req.body.isPublished) {
      assertExtractionValidated(quiz);
      assertAcademicFieldsComplete(quiz);
      assertStudentListConfirmed(quiz);
      if (quiz.questionsCount === 0) {
        throw new ApiError(400, 'Add at least one question before publishing this quiz.');
      }
    }
    quiz.isPublished = Boolean(req.body.isPublished);
  }

  await quiz.save();

  res.json({
    success: true,
    message: 'Quiz updated successfully.',
    data: { quiz: serializeQuiz(quiz) }
  });
});

export const togglePublish = asyncHandler(async (req, res) => {
  const quiz = await Quiz.findById(req.params.id);
  if (!quiz) throw new ApiError(404, 'Quiz not found');
  if (req.user.role !== 'admin') assertOwnership(quiz, req.user);

  if (!quiz.isPublished) {
    assertExtractionValidated(quiz);
    assertAcademicFieldsComplete(quiz);
    assertStudentListConfirmed(quiz);
    if (quiz.questionsCount === 0) {
      throw new ApiError(400, 'Add at least one question before publishing this quiz.');
    }
  }

  quiz.isPublished = !quiz.isPublished;
  await quiz.save();

  res.json({
    success: true,
    message: quiz.isPublished ? 'Quiz published successfully.' : 'Quiz moved back to draft.',
    data: { quiz: serializeQuiz(quiz) }
  });
});

export const deleteQuiz = asyncHandler(async (req, res) => {
  const quiz = await Quiz.findById(req.params.id);
  if (!quiz) throw new ApiError(404, 'Quiz not found');
  assertOwnership(quiz, req.user);

  const activeAttempts = await QuizAttempt.countDocuments({ quiz: quiz._id, status: 'in-progress' });
  if (activeAttempts > 0) {
    throw new ApiError(
      409,
      `This quiz has ${activeAttempts} active attempt(s). Wait for them to finish before deleting.`
    );
  }

  await removeStoredPdf(quiz);
  await removeExtractionFiles(quiz._id);

  await Promise.all([
    Question.deleteMany({ quiz: quiz._id }),
    QuestionExtraction.deleteMany({ quiz: quiz._id }),
    ExamInformation.deleteMany({ quiz: quiz._id }),
    Result.deleteMany({ quiz: quiz._id }),
    Violation.deleteMany({ quiz: quiz._id }),
    QuizAttempt.deleteMany({ quiz: quiz._id }),
    Quiz.findByIdAndDelete(quiz._id)
  ]);

  res.json({ success: true, message: 'Quiz and all related records deleted.' });
});

export const getQuizStatistics = asyncHandler(async (req, res) => {
  const quiz = await Quiz.findById(req.params.id).populate('createdBy', 'name subjectName subjectCode');
  if (!quiz) throw new ApiError(404, 'Quiz not found');
  if (req.user.role !== 'admin') assertOwnership(quiz, req.user);

  const [results, attemptCount, startedStudentCount, violationCount, violationGroups] = await Promise.all([
    Result.find({ quiz: quiz._id })
      .populate('student', 'name email studentId rollNumber department')
      .sort({ submittedAt: -1 })
      .lean(),
    QuizAttempt.countDocuments({ quiz: quiz._id }),
    QuizAttempt.distinct('student', { quiz: quiz._id }).then((ids) => ids.length),
    Violation.countDocuments({ quiz: quiz._id }),
    Violation.aggregate([
      { $match: { quiz: quiz._id } },
      { $group: { _id: '$type', count: { $sum: 1 } } },
      { $sort: { count: -1 } }
    ])
  ]);

  const averagePercentage = results.length
    ? results.reduce((sum, result) => sum + result.percentage, 0) / results.length
    : 0;
  const passCount = results.filter((result) => result.passed).length;
  const highest = results.reduce((max, result) => Math.max(max, result.percentage), 0);
  const lowest = results.length
    ? results.reduce((min, result) => Math.min(min, result.percentage), 100)
    : 0;

  const distribution = [
    { range: '0-20%', count: results.filter((r) => r.percentage < 20).length },
    { range: '20-40%', count: results.filter((r) => r.percentage >= 20 && r.percentage < 40).length },
    { range: '40-60%', count: results.filter((r) => r.percentage >= 40 && r.percentage < 60).length },
    { range: '60-80%', count: results.filter((r) => r.percentage >= 60 && r.percentage < 80).length },
    { range: '80-100%', count: results.filter((r) => r.percentage >= 80).length }
  ];

  res.json({
    success: true,
    data: {
      quiz: {
        ...serializeQuiz(quiz),
        availability: getAvailability(quiz)
      },
      stats: {
        totalAttempts: attemptCount,
        submissions: results.length,
        maxParticipants: quiz.maxParticipants ?? 50,
        startedCount: startedStudentCount,
        participationLimitReached: startedStudentCount >= (quiz.maxParticipants ?? 50),
        averagePercentage: Number(averagePercentage.toFixed(2)),
        passRate: results.length ? Number(((passCount / results.length) * 100).toFixed(2)) : 0,
        passCount,
        failCount: results.length - passCount,
        highestPercentage: Number(highest.toFixed(2)),
        lowestPercentage: Number(lowest.toFixed(2)),
        totalViolations: violationCount,
        uniqueStudents: new Set(results.map((result) => result.student?._id?.toString())).size,
        distribution,
        violationsByType: violationGroups.map((item) => ({ type: item._id, count: item.count }))
      },
      results: results.map((result) => ({
        id: result._id.toString(),
        student: result.student
          ? {
              id: result.student._id.toString(),
              name: result.student.name,
              email: result.student.email,
              studentId: result.student.studentId,
              rollNumber: result.student.rollNumber,
              department: result.student.department
            }
          : null,
        studentName: result.studentName || result.student?.name,
        rollNumber: result.rollNumber || result.student?.rollNumber || result.student?.studentId,
        department: result.department || result.student?.department,
        subjectName: result.subjectName || quiz.subjectName || quiz.subject,
        subjectCode: result.subjectCode || quiz.subjectCode,
        examTitle: result.examTitle || quiz.title,
        score: result.score,
        totalMarks: result.totalMarks,
        percentage: result.percentage,
        passed: result.passed,
        correctCount: result.correctCount,
        wrongCount: result.wrongCount,
        unansweredCount: result.unansweredCount,
        violationCount: result.violationCount,
        submittedAt: result.submittedAt
      }))
    }
  });
});

export async function removeStoredPdf(quiz) {
  if (quiz.pdfFileName) {
    const target = path.join(pdfDir, path.basename(quiz.pdfFileName));
    await fs.promises.unlink(target).catch(() => {});
  }
  quiz.pdfUrl = undefined;
  quiz.pdfFileName = undefined;
  quiz.pdfOriginalName = undefined;
  quiz.pdfUploadedAt = undefined;
}

async function removeExtractionFiles(quizId) {
  const extractions = await QuestionExtraction.find({ quiz: quizId })
    .select('filePath answerKeyFilePath')
    .lean();
  const root = path.resolve(pdfDir);
  const targets = new Set();

  for (const extraction of extractions) {
    for (const filePath of [extraction.filePath, extraction.answerKeyFilePath]) {
      if (!filePath) continue;
      const resolved = path.resolve(filePath);
      if (resolved.startsWith(`${root}${path.sep}`)) targets.add(resolved);
    }
  }

  await Promise.all(
    [...targets].map((filePath) => fs.promises.unlink(filePath).catch(() => {}))
  );
}

export const uploadQuizPdf = asyncHandler(async (req, res) => {
  const cleanupUpload = () => {
    if (req.file?.path) fs.promises.unlink(req.file.path).catch(() => {});
  };

  const quiz = await Quiz.findById(req.params.id);
  if (!quiz) {
    cleanupUpload();
    throw new ApiError(404, 'Quiz not found');
  }

  try {
    assertOwnership(quiz, req.user);
  } catch (error) {
    cleanupUpload();
    throw error;
  }

  if (!req.file) {
    throw new ApiError(400, 'Please choose a PDF file to upload.');
  }

  await removeStoredPdf(quiz);
  quiz.pdfUrl = `/uploads/pdfs/${req.file.filename}`;
  quiz.pdfFileName = req.file.filename;
  quiz.pdfOriginalName = req.file.originalname;
  quiz.pdfUploadedAt = new Date();
  await quiz.save();

  res.status(201).json({
    success: true,
    message: 'PDF uploaded successfully.',
    data: { quiz: serializeQuiz(quiz) }
  });
});

export const deleteQuizPdf = asyncHandler(async (req, res) => {
  const quiz = await Quiz.findById(req.params.id);
  if (!quiz) throw new ApiError(404, 'Quiz not found');
  assertOwnership(quiz, req.user);

  await removeStoredPdf(quiz);
  await quiz.save();

  res.json({
    success: true,
    message: 'Quiz PDF removed.',
    data: { quiz: serializeQuiz(quiz) }
  });
});

function parseStudentListFromText(text) {
  const lines = text.split(/\r?\n/);
  const students = [];
  const seen = new Set();

  const rollNumberPattern = /\b([A-Za-z]{1,4}[- ]?\d{3,8}|STU[- ]?\d{4,8}|CS\d{4}|[A-Z]{2,4}\d{4,6})\b/;

  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) continue;

    const rollMatch = trimmed.match(rollNumberPattern);
    if (!rollMatch) continue;

    const rollNumber = normalizeRollNumber(rollMatch[1]);
    if (seen.has(rollNumber)) continue;
    seen.add(rollNumber);

    let name = trimmed.replace(rollMatch[0], '').replace(/[-:|,.\s]+/g, ' ').trim();
    if (!name || name.length < 2) {
      name = `Student ${rollNumber}`;
    }

    students.push({ name, rollNumber });
  }

  return students;
}

async function extractPdfText(filePath) {
  const buffer = await fsp.readFile(filePath);
  const loadingTask = getDocument({
    data: new Uint8Array(buffer),
    useSystemFonts: true
  });
  const document = await loadingTask.promise;
  try {
    const pages = [];
    for (let pageNumber = 1; pageNumber <= document.numPages; pageNumber += 1) {
      const page = await document.getPage(pageNumber);
      const content = await page.getTextContent();
      let output = '';
      let lastY = null;
      for (const item of content.items) {
        if (!item || typeof item.str !== 'string') continue;
        const y = Math.round(item.transform?.[5] ?? 0);
        if (lastY !== null && Math.abs(y - lastY) > 2) output += '\n';
        else if (item.hasEOL) output += '\n';
        output += item.str;
        if (item.hasEOL) output += '\n';
        lastY = y;
      }
      pages.push(output);
    }
    return pages.join('\n');
  } finally {
    await loadingTask.destroy().catch(() => {});
  }
}

export const uploadStudentListPdf = asyncHandler(async (req, res) => {
  const quiz = await Quiz.findById(req.params.id);
  if (!quiz) throw new ApiError(404, 'Quiz not found');
  const creatorId = quiz.createdBy?._id || quiz.createdBy;
  if (req.user.role !== 'admin' && creatorId?.toString() !== req.user._id.toString()) {
    throw new ApiError(403, 'You can only manage quizzes that you created.');
  }

  if (!req.file) {
    throw new ApiError(400, 'Student list PDF file is required.');
  }

  await fsp.unlink(req.file.path).catch(() => {});

  quiz.studentListPdfUrl = `/uploads/pdfs/${req.file.filename}`;
  quiz.studentListPdfFileName = req.file.filename;
  quiz.studentListPdfOriginalName = req.file.originalname;
  quiz.studentListPdfUploadedAt = new Date();
  quiz.studentListExtractionStatus = 'none';
  quiz.studentListExtracted = false;
  quiz.authorizedStudentsCount = 0;
  await quiz.save();

  res.json({
    success: true,
    message: 'Student list PDF uploaded successfully.',
    data: {
      quiz: serializeQuiz(quiz),
      studentListPdf: {
        url: quiz.studentListPdfUrl,
        fileName: quiz.studentListPdfOriginalName,
        uploadedAt: quiz.studentListPdfUploadedAt
      }
    }
  });
});

export const extractStudentList = asyncHandler(async (req, res) => {
  const quiz = await Quiz.findById(req.params.id);
  if (!quiz) throw new ApiError(404, 'Quiz not found');
  const creatorId = quiz.createdBy?._id || quiz.createdBy;
  if (req.user.role !== 'admin' && creatorId?.toString() !== req.user._id.toString()) {
    throw new ApiError(403, 'You can only manage quizzes that you created.');
  }

  if (!quiz.studentListPdfFileName) {
    throw new ApiError(400, 'No student list PDF uploaded for this quiz.');
  }

  const filePath = path.join(pdfDir, path.basename(quiz.studentListPdfFileName));
  try {
    await fsp.access(filePath);
  } catch {
    throw new ApiError(400, 'Student list PDF file not found. Please upload it again.');
  }

  quiz.studentListExtractionStatus = 'processing';
  await quiz.save();

  try {
    const text = await extractPdfText(filePath);
    const students = parseStudentListFromText(text);

    if (students.length === 0) {
      quiz.studentListExtractionStatus = 'failed';
      await quiz.save();
      throw new ApiError(400, 'No valid student names and roll numbers could be extracted from this PDF.');
    }

    quiz.studentListExtractionStatus = 'ready';
    quiz.studentListExtracted = true;
    await quiz.save();

    res.json({
      success: true,
      message: `Extracted ${students.length} student(s) from the PDF.`,
      data: {
        students,
        count: students.length,
        quiz: serializeQuiz(quiz)
      }
    });
  } catch (error) {
    if (error.name === 'ApiError') throw error;
    quiz.studentListExtractionStatus = 'failed';
    await quiz.save();
    throw new ApiError(400, 'Unable to extract text from this PDF. Please ensure it contains readable text.');
  }
});

export const confirmStudentList = asyncHandler(async (req, res) => {
  const quiz = await Quiz.findById(req.params.id);
  if (!quiz) throw new ApiError(404, 'Quiz not found');
  const creatorId = quiz.createdBy?._id || quiz.createdBy;
  if (req.user.role !== 'admin' && creatorId?.toString() !== req.user._id.toString()) {
    throw new ApiError(403, 'You can only manage quizzes that you created.');
  }

  if (quiz.studentListExtractionStatus !== 'ready') {
    throw new ApiError(400, 'No extracted student list to confirm. Extract the PDF first.');
  }

  const { students } = req.body;
  if (!Array.isArray(students) || students.length === 0) {
    throw new ApiError(400, 'At least one student is required to confirm the list.');
  }

  const created = [];
  const errors = [];
  const seen = new Set();

  for (let index = 0; index < students.length; index += 1) {
    const student = students[index];
    const rollNumber = normalizeRollNumber(student.rollNumber || '');
    const name = String(student.name || '').trim();

    if (!name || !rollNumber) {
      errors.push({ row: index + 1, error: 'Name and roll number are required.' });
      continue;
    }

    if (seen.has(rollNumber)) {
      errors.push({ row: index + 1, rollNumber, error: 'Duplicate roll number in the list.' });
      continue;
    }
    seen.add(rollNumber);

    try {
      const existing = await RegisteredStudent.findOne({
        rollNumber,
        quiz: quiz._id,
        createdBy: req.user._id
      });
      if (existing) {
        errors.push({ row: index + 1, rollNumber, error: `Roll number ${rollNumber} is already authorized.` });
        continue;
      }

      const doc = await RegisteredStudent.create({
        name,
        rollNumber,
        department: quiz.department,
        class: quiz.class,
        semester: quiz.semester,
        section: quiz.section,
        subjectName: quiz.subjectName || quiz.subject,
        subjectCode: quiz.subjectCode || '',
        createdBy: req.user._id,
        quiz: quiz._id,
        isActive: true
      });
      created.push(doc);
    } catch (error) {
      errors.push({ row: index + 1, rollNumber, error: error.message });
    }
  }

  if (created.length === 0) {
    throw new ApiError(400, 'No students could be authorized. All entries had errors.');
  }

  quiz.studentListExtractionStatus = 'confirmed';
  quiz.authorizedStudentsCount = created.length;
  await quiz.save();

  res.json({
    success: true,
    message: `Confirmed and authorized ${created.length} student(s) for this quiz.${errors.length > 0 ? ` ${errors.length} entry(ies) had errors.` : ''}`,
    data: {
      created,
      errors,
      count: created.length,
      quiz: serializeQuiz(quiz)
    }
  });
});

export const getStudentListStatus = asyncHandler(async (req, res) => {
  const quiz = await Quiz.findById(req.params.id);
  if (!quiz) throw new ApiError(404, 'Quiz not found');
  const creatorId = quiz.createdBy?._id || quiz.createdBy;
  if (req.user.role !== 'admin' && creatorId?.toString() !== req.user._id.toString()) {
    throw new ApiError(403, 'You can only manage quizzes that you created.');
  }

  let students = [];
  if (quiz.studentListExtractionStatus === 'confirmed') {
    students = await RegisteredStudent.find({
      quiz: quiz._id,
      createdBy: req.user._id,
      isActive: true
    }).sort({ rollNumber: 1 }).lean();
  }

  res.json({
    success: true,
    data: {
      quizId: quiz._id.toString(),
      studentListPdf: {
        url: quiz.studentListPdfUrl,
        fileName: quiz.studentListPdfOriginalName,
        uploadedAt: quiz.studentListPdfUploadedAt
      },
      extractionStatus: quiz.studentListExtractionStatus,
      extracted: quiz.studentListExtracted,
      confirmed: quiz.studentListExtractionStatus === 'confirmed',
      authorizedStudentsCount: quiz.authorizedStudentsCount,
      students
    }
  });
});

function validateSubjectCode(code) {
  return /^[A-Za-z]{2,12}-\d{2,4}$/.test(String(code).trim().toUpperCase());
}

export const listAuthorizedStudents = asyncHandler(async (req, res) => {
  const quiz = await Quiz.findById(req.params.id);
  if (!quiz) throw new ApiError(404, 'Quiz not found');
  assertOwnership(quiz, req.user);

  const { search, isActive, page = 1, limit = 50 } = req.query;
  const pageNumber = Math.max(1, Number(page));
  const limitNumber = Math.min(100, Math.max(1, Number(limit)));

  const query = { quiz: quiz._id, createdBy: req.user._id };
  if (isActive !== undefined) query.isActive = isActive === 'true';
  if (search) {
    const escaped = String(search).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const regex = new RegExp(escaped, 'i');
    query.$or = [{ name: regex }, { rollNumber: regex }, { department: regex }];
  }

  const [students, total] = await Promise.all([
    RegisteredStudent.find(query)
      .sort({ rollNumber: 1 })
      .skip((pageNumber - 1) * limitNumber)
      .limit(limitNumber)
      .lean(),
    RegisteredStudent.countDocuments(query)
  ]);

  res.json({
    success: true,
    data: {
      students,
      pagination: {
        total,
        page: pageNumber,
        pages: Math.ceil(total / limitNumber) || 1,
        limit: limitNumber
      }
    }
  });
});

export const addAuthorizedStudent = asyncHandler(async (req, res) => {
  const quiz = await Quiz.findById(req.params.id);
  if (!quiz) throw new ApiError(404, 'Quiz not found');
  assertOwnership(quiz, req.user);

  const {
    name, rollNumber, university, department, class: className,
    semester, section, subjectName, subjectCode
  } = req.body;

  if (!name || !name.trim()) throw new ApiError(400, 'Student name is required.');
  if (!rollNumber || !rollNumber.trim()) throw new ApiError(400, 'Roll number is required.');
  if (!department || !department.trim()) throw new ApiError(400, 'Department is required.');
  if (!className || !className.trim()) throw new ApiError(400, 'Class is required.');
  if (!semester || !semester.trim()) throw new ApiError(400, 'Semester is required.');
  if (!section || !section.trim()) throw new ApiError(400, 'Section is required.');
  if (!subjectName || !subjectName.trim()) throw new ApiError(400, 'Subject name is required.');
  if (!subjectCode || !subjectCode.trim()) throw new ApiError(400, 'Subject code is required.');

  const normalizedSubjectCode = String(subjectCode).trim().toUpperCase();
  if (!validateSubjectCode(normalizedSubjectCode)) {
    throw new ApiError(400, 'Subject code must look like DBMS-301.');
  }

  const existing = await RegisteredStudent.findOne({
    rollNumber: normalizeRollNumber(rollNumber),
    quiz: quiz._id,
    createdBy: req.user._id
  });
  if (existing) {
    throw new ApiError(409, `Roll number ${rollNumber} is already authorized for this quiz.`);
  }

  const registeredStudent = await RegisteredStudent.create({
    name: name.trim(),
    rollNumber: normalizeRollNumber(rollNumber),
    university: university ? university.trim() : undefined,
    department: department.trim(),
    class: className.trim(),
    semester: semester.trim(),
    section: section.trim(),
    subjectName: subjectName.trim(),
    subjectCode: normalizedSubjectCode,
    createdBy: req.user._id,
    quiz: quiz._id,
    isActive: true
  });

  res.status(201).json({
    success: true,
    message: 'Student authorized for this quiz.',
    data: { registeredStudent }
  });
});

export const uploadAuthorizedStudents = asyncHandler(async (req, res) => {
  const quiz = await Quiz.findById(req.params.id);
  if (!quiz) throw new ApiError(404, 'Quiz not found');
  assertOwnership(quiz, req.user);

  if (!req.file) {
    throw new ApiError(400, 'Excel or CSV file is required.');
  }

  const fs = await import('fs');
  const ext = path.extname(req.file.originalname).toLowerCase();
  let rows;

  if (ext === '.csv' || ext === '.txt') {
    const text = fs.readFileSync(req.file.path, 'utf8');
    const lines = text.split(/\r?\n/).filter((line) => line.trim().length > 0);
    if (lines.length === 0) {
      throw new ApiError(400, 'File is empty.');
    }
    const parseLine = (line) => {
      const fields = [];
      let current = '';
      let inQuotes = false;
      for (let i = 0; i < line.length; i += 1) {
        const char = line[i];
        if (char === '"') {
          if (inQuotes && line[i + 1] === '"') {
            current += '"';
            i += 1;
          } else {
            inQuotes = !inQuotes;
          }
        } else if (char === ',' && !inQuotes) {
          fields.push(current);
          current = '';
        } else {
          current += char;
        }
      }
      fields.push(current);
      return fields.map((field) => field.replace(/^"|"$/, '').trim());
    };
    const headers = parseLine(lines[0]).map((h) => h.toLowerCase().replace(/[^a-z0-9]/g, '_'));
    rows = lines.slice(1).map((line) => {
      const values = parseLine(line);
      const row = {};
      headers.forEach((header, index) => {
        row[header] = values[index] || '';
      });
      return row;
    });
  } else if (ext === '.xlsx' || ext === '.xls') {
    const workbook = XLSX.readFile(req.file.path);
    const sheetName = workbook.SheetNames[0];
    const sheet = workbook.Sheets[sheetName];
    rows = XLSX.utils.sheet_to_json(sheet, { header: 1, defval: '' });
    if (rows.length === 0) {
      throw new ApiError(400, 'File is empty.');
    }
    const headerRow = rows[0];
    rows = rows.slice(1).map((values) => {
      const row = {};
      headerRow.forEach((header, index) => {
        row[String(header).toLowerCase().replace(/[^a-z0-9]/g, '_')] = values[index] || '';
      });
      return row;
    });
  } else {
    throw new ApiError(400, 'Only Excel (.xlsx, .xls) or CSV (.csv) files are accepted.');
  }

  const requiredFields = ['name', 'roll_number', 'department', 'class', 'semester', 'section', 'subject_name', 'subject_code'];
  const missingFields = requiredFields.filter((field) => !Object.keys(rows[0] || {}).includes(field));
  if (missingFields.length > 0) {
    throw new ApiError(400, `File is missing required columns: ${missingFields.join(', ')}.`);
  }

  const created = [];
  const errors = [];
  const seen = new Set();
  const normalizedSubjectCode = String(quiz.subjectCode || '').toUpperCase();

  for (let index = 0; index < rows.length; index += 1) {
    const rowNumber = index + 2;
    const row = rows[index];
    try {
      const name = String(row.name || '').trim();
      const rollNumber = normalizeRollNumber(row.roll_number || row.rollnumber || '');
      const department = String(row.department || '').trim();
      const className = String(row.class || '').trim();
      const semester = String(row.semester || '').trim();
      const section = String(row.section || '').trim();
      const subjectName = String(row.subject_name || row.subjectname || '').trim();
      const subjectCode = String(row.subject_code || row.subjectcode || '').trim().toUpperCase();

      if (!name || !rollNumber || !department || !className || !semester || !section || !subjectName || !subjectCode) {
        throw new Error('One or more required fields are empty.');
      }

      if (!validateSubjectCode(subjectCode)) {
        throw new Error(`Invalid subject code '${subjectCode}'. Must look like DBMS-301.`);
      }

      const dedupeKey = rollNumber;
      if (seen.has(dedupeKey)) {
        throw new Error(`Duplicate roll number ${rollNumber} within this file.`);
      }
      seen.add(dedupeKey);

      const existing = await RegisteredStudent.findOne({
        rollNumber,
        quiz: quiz._id,
        createdBy: req.user._id
      });
      if (existing) {
        throw new Error(`Roll number ${rollNumber} is already authorized for this quiz.`);
      }

      const doc = await RegisteredStudent.create({
        name,
        rollNumber,
        university: String(row.university || '').trim() || undefined,
        department,
        class: className,
        semester,
        section,
        subjectName,
        subjectCode: subjectCode || normalizedSubjectCode,
        createdBy: req.user._id,
        quiz: quiz._id,
        isActive: true
      });
      created.push(doc);
    } catch (error) {
      errors.push({ row: rowNumber, rollNumber: row.roll_number || row.rollnumber || '—', error: error.message });
    }
  }

  try {
    fs.unlinkSync(req.file.path);
  } catch {
    // Ignore cleanup errors
  }

  res.status(201).json({
    success: true,
    message: `Authorized ${created.length} student(s) for this quiz.${errors.length > 0 ? ` ${errors.length} row(s) had errors.` : ''}`,
    data: { created, errors }
  });
});

export const removeAuthorizedStudent = asyncHandler(async (req, res) => {
  const quiz = await Quiz.findById(req.params.id);
  if (!quiz) throw new ApiError(404, 'Quiz not found');
  assertOwnership(quiz, req.user);

  const registeredStudent = await RegisteredStudent.findOneAndDelete({
    _id: req.params.studentId,
    quiz: quiz._id,
    createdBy: req.user._id
  });
  if (!registeredStudent) {
    throw new ApiError(404, 'Authorized student not found.');
  }

  res.json({
    success: true,
    message: 'Authorized student removed from this quiz.'
  });
});

export const getQuizAttemptHistory = asyncHandler(async (req, res) => {
  const quiz = await Quiz.findById(req.params.id);
  if (!quiz) throw new ApiError(404, 'Quiz not found');
  assertOwnership(quiz, req.user);

  const { page = 1, limit = 50, search } = req.query;
  const pageNumber = Math.max(1, Number(page));
  const limitNumber = Math.min(100, Math.max(1, Number(limit)));

  const query = { quiz: quiz._id, status: { $ne: 'in-progress' } };
  if (search) {
    const escaped = String(search).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const regex = new RegExp(escaped, 'i');
    query.$or = [
      { studentName: regex },
      { rollNumber: regex },
      { department: regex }
    ];
  }

  const [attempts, total] = await Promise.all([
    QuizAttempt.find(query)
      .populate('student', 'name email studentId rollNumber department')
      .sort({ submittedAt: -1 })
      .skip((pageNumber - 1) * limitNumber)
      .limit(limitNumber)
      .lean(),
    QuizAttempt.countDocuments(query)
  ]);

  const results = await Result.find({
    attempt: { $in: attempts.map((a) => a._id) }
  }).select('attempt score percentage passed submittedAt attemptNumber').lean();
  const resultMap = new Map(results.map((r) => [r.attempt.toString(), r]));

  const history = attempts.map((attempt) => {
    const result = resultMap.get(attempt._id.toString());
    return {
      id: attempt._id.toString(),
      attemptNumber: attempt.attemptNumber,
      student: attempt.student
        ? {
            id: attempt.student._id.toString(),
            name: attempt.student.name,
            email: attempt.student.email,
            studentId: attempt.student.studentId,
            rollNumber: attempt.student.rollNumber,
            department: attempt.student.department
          }
        : null,
      studentName: attempt.studentName,
      rollNumber: attempt.rollNumber,
      department: attempt.department,
      score: result ? result.score : null,
      percentage: result ? result.percentage : null,
      passed: result ? result.passed : null,
      submittedAt: attempt.submittedAt,
      status: attempt.status,
      violationsCount: attempt.violationsCount,
      canReset: true
    };
  });

  res.json({
    success: true,
    data: {
      attempts: history,
      pagination: {
        total,
        page: pageNumber,
        pages: Math.ceil(total / limitNumber) || 1,
        limit: limitNumber
      }
    }
  });
});

export const verifyStudentRollNumber = asyncHandler(async (req, res) => {
  const { quizId } = req.params;
  const { rollNumber } = req.query;

  if (!quizId) throw new ApiError(400, 'Quiz ID is required.');
  if (!rollNumber) throw new ApiError(400, 'Roll number is required.');

  const quiz = await Quiz.findById(quizId);
  if (!quiz || !quiz.isPublished) {
    throw new ApiError(404, 'Quiz not found.');
  }

  // Only check if this quiz has a confirmed student list
  if (quiz.studentListExtractionStatus !== 'confirmed') {
    return res.json({
      success: true,
      verified: true,
      message: 'This quiz does not require roll number verification.',
      data: { student: null }
    });
  }

  const normalizedRollNumber = normalizeRollNumber(rollNumber);

  const registeredStudent = await RegisteredStudent.findOne({
    rollNumber: normalizedRollNumber,
    quiz: quiz._id,
    createdBy: quiz.createdBy,
    isActive: true
  });

  if (!registeredStudent) {
    return res.json({
      success: false,
      verified: false,
      message: 'Access denied. Your roll number is not authorized for this quiz.'
    });
  }

  return res.json({
    success: true,
    verified: true,
    message: 'Your roll number is verified. You can attempt this quiz.',
    data: {
      student: {
        name: registeredStudent.name,
        rollNumber: registeredStudent.rollNumber,
        department: registeredStudent.department,
        class: registeredStudent.class,
        semester: registeredStudent.semester,
        section: registeredStudent.section,
        subjectName: registeredStudent.subjectName,
        subjectCode: registeredStudent.subjectCode
      }
    }
  });
});

