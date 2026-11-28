import Result from '../models/Result.js';
import Quiz from '../models/Quiz.js';
import ApiError from '../utils/ApiError.js';
import asyncHandler from '../utils/asyncHandler.js';
import { isTeacher } from '../middleware/auth.js';
import { serializeResult } from '../utils/serializers.js';

function escapeRegex(value = '') {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function assertTeacherCanViewResult(result, user) {
  if (user.role === 'admin') return;
  const creatorId = result.quiz?.createdBy?._id || result.quiz?.createdBy;
  if (!creatorId || creatorId.toString() !== user._id.toString()) {
    throw new ApiError(403, 'You can only view results for quizzes you created.');
  }
}

function resolveSort(sort = '') {
  switch (sort) {
    case 'marks_asc':
      return { score: 1, submittedAt: -1 };
    case 'marks_desc':
      return { score: -1, submittedAt: -1 };
    case 'percentage_asc':
      return { percentage: 1, submittedAt: -1 };
    case 'percentage_desc':
      return { percentage: -1, submittedAt: -1 };
    case 'name_asc':
      return { studentName: 1, submittedAt: -1 };
    case 'name_desc':
      return { studentName: -1, submittedAt: -1 };
    case 'date_asc':
      return { submittedAt: 1 };
    case 'date_desc':
    default:
      return { submittedAt: -1 };
  }
}

async function buildResultQuery(req) {
  const { quiz, student, passed, subject, university, department, semester, section, search = '' } = req.query;
  const query = {};

  if (student) query.student = student;
  if (passed === 'true') query.passed = true;
  if (passed === 'false') query.passed = false;

  if (req.user.role !== 'admin') {
    const academicQuizFilter = { createdBy: req.user._id };
    if (university) academicQuizFilter.university = university;
    if (department) academicQuizFilter.department = department;
    if (semester) academicQuizFilter.semester = semester;
    if (section) academicQuizFilter.section = section;
    if (quiz) academicQuizFilter._id = quiz;

    const ownedQuizIds = await Quiz.find(academicQuizFilter).distinct('_id');
    if (quiz && ownedQuizIds.length === 0) {
      throw new ApiError(403, 'You can only view results for quizzes you created.');
    }
    query.quiz = quiz && !university && !department && !semester && !section ? quiz : { $in: ownedQuizIds };
  } else {
    if (quiz || university || department || semester || section) {
      const academicQuizFilter = {};
      if (quiz) academicQuizFilter._id = quiz;
      if (university) academicQuizFilter.university = university;
      if (department) academicQuizFilter.department = department;
      if (semester) academicQuizFilter.semester = semester;
      if (section) academicQuizFilter.section = section;
      const matchingQuizIds = await Quiz.find(academicQuizFilter).distinct('_id');
      query.quiz = { $in: matchingQuizIds };
    }
  }

  const conditions = [];
  if (search) {
    const regex = new RegExp(escapeRegex(search), 'i');
    conditions.push({
      $or: [
        { studentName: regex },
        { rollNumber: regex },
        { department: regex },
        { subjectName: regex },
        { subjectCode: regex },
        { examTitle: regex }
      ]
    });
  }
  if (subject) {
    const subjectRegex = new RegExp(`^${escapeRegex(subject)}$`, 'i');
    conditions.push({
      $or: [{ subjectName: subjectRegex }, { subjectCode: subjectRegex }]
    });
  }
  if (conditions.length) query.$and = conditions;

  return query;
}

function csvCell(value) {
  if (value === null || value === undefined) return '';
  const text = String(value);
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

export const getMyResults = asyncHandler(async (req, res) => {
  const results = await Result.find({ student: req.user._id })
    .populate('quiz', 'title subject subjectName subjectCode totalMarks passingMarks')
    .sort({ submittedAt: -1 });

  res.json({
    success: true,
    data: {
      results: results.map((result) => serializeResult(result, { includeAnswers: false }))
    }
  });
});

export const getResultById = asyncHandler(async (req, res) => {
  const result = await Result.findById(req.params.id)
    .populate('quiz', 'title subject subjectName subjectCode totalMarks passingMarks showCorrectAnswers createdBy')
    .populate('student', 'name email studentId rollNumber department');

  if (!result) throw new ApiError(404, 'Result not found');

  const isOwner = result.student?._id?.toString() === req.user._id.toString();
  if (!isOwner) {
    if (!isTeacher(req.user)) throw new ApiError(403, 'You cannot view this result.');
    assertTeacherCanViewResult(result, req.user);
  }

  const includeExplanations = isTeacher(req.user) || result.showCorrectAnswers;

  res.json({
    success: true,
    data: {
      result: serializeResult(result, { includeAnswers: true, includeExplanations })
    }
  });
});

export const getResultByAttempt = asyncHandler(async (req, res) => {
  const result = await Result.findOne({ attempt: req.params.attemptId })
    .populate('quiz', 'title subject subjectName subjectCode totalMarks passingMarks showCorrectAnswers createdBy')
    .populate('student', 'name email studentId rollNumber department');

  if (!result) throw new ApiError(404, 'Result not found for this attempt');

  const isOwner = result.student?._id?.toString() === req.user._id.toString();
  if (!isOwner) {
    if (!isTeacher(req.user)) throw new ApiError(403, 'You cannot view this result.');
    assertTeacherCanViewResult(result, req.user);
  }

  const includeExplanations = isTeacher(req.user) || result.showCorrectAnswers;

  res.json({
    success: true,
    data: { result: serializeResult(result, { includeAnswers: true, includeExplanations }) }
  });
});

export const listAllResults = asyncHandler(async (req, res) => {
  const { page = 1, limit = 25, sort = 'date_desc' } = req.query;
  const pageNumber = Math.max(1, Number(page));
  const limitNumber = Math.min(100, Math.max(1, Number(limit)));
  const query = await buildResultQuery(req);

  const [results, total] = await Promise.all([
    Result.find(query)
      .populate('quiz', 'title subject subjectName subjectCode totalMarks passingMarks')
      .populate('student', 'name email studentId rollNumber department')
      .sort(resolveSort(sort))
      .skip((pageNumber - 1) * limitNumber)
      .limit(limitNumber),
    Result.countDocuments(query)
  ]);

  res.json({
    success: true,
    data: {
      results: results.map((result) => serializeResult(result, { includeAnswers: false })),
      pagination: {
        total,
        page: pageNumber,
        pages: Math.ceil(total / limitNumber) || 1,
        limit: limitNumber
      }
    }
  });
});

export const exportResults = asyncHandler(async (req, res) => {
  const query = await buildResultQuery(req);
  const results = await Result.find(query)
    .populate('quiz', 'title subject subjectName subjectCode totalMarks passingMarks')
    .populate('student', 'name email studentId rollNumber department')
    .sort(resolveSort(req.query.sort));

  const headers = [
    'Student Name',
    'Roll Number',
    'Department',
    'Email',
    'Quiz',
    'Subject Name',
    'Subject Code',
    'Obtained Marks',
    'Total Marks',
    'Percentage',
    'Outcome',
    'Correct',
    'Incorrect',
    'Unanswered',
    'Violations',
    'Submitted At'
  ];

  const rows = results.map((result) => {
    const student = result.student || {};
    const quiz = result.quiz || {};
    return [
      result.studentName || student.name || '',
      result.rollNumber || student.rollNumber || student.studentId || '',
      result.department || student.department || '',
      student.email || '',
      result.examTitle || quiz.title || '',
      result.subjectName || quiz.subjectName || quiz.subject || '',
      result.subjectCode || quiz.subjectCode || '',
      result.score,
      result.totalMarks,
      `${result.percentage}%`,
      result.passed ? 'Passed' : 'Failed',
      result.correctCount,
      result.wrongCount,
      result.unansweredCount,
      result.violationCount,
      result.submittedAt ? new Date(result.submittedAt).toISOString() : ''
    ];
  });

  const csv = [headers, ...rows].map((row) => row.map(csvCell).join(',')).join('\r\n');
  const filename = `quiz-results-${new Date().toISOString().slice(0, 10)}.csv`;

  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
  res.send(`\uFEFF${csv}`);
});
