import User from '../models/User.js';
import Quiz from '../models/Quiz.js';
import QuizAttempt from '../models/QuizAttempt.js';
import Result from '../models/Result.js';
import Violation from '../models/Violation.js';
import asyncHandler from '../utils/asyncHandler.js';
import { serializeQuiz } from '../utils/serializers.js';

function dayKey(date) {
  return date.toISOString().slice(0, 10);
}

export const getDashboard = asyncHandler(async (req, res) => {
  const now = new Date();
  const sevenDaysAgo = new Date(now);
  sevenDaysAgo.setDate(sevenDaysAgo.getDate() - 6);
  sevenDaysAgo.setHours(0, 0, 0, 0);

  const isAdmin = req.user.role === 'admin';
  const quizScope = isAdmin ? {} : { createdBy: req.user._id };
  const ownedQuizIds = isAdmin ? null : await Quiz.find(quizScope).distinct('_id');
  const resultScope = isAdmin ? {} : { quiz: { $in: ownedQuizIds } };
  const attemptScope = resultScope;
  const violationScope = resultScope;

  const [
    totalQuizzes,
    publishedQuizzes,
    activeQuizzes,
    totalAttempts,
    activeAttempts,
    totalResults,
    totalViolations,
    averageAgg,
    passCount,
    recentResults,
    quizPerformance,
    topStudents,
    attemptTrendRaw,
    violationSummary,
    allStudentCount,
    scopedStudents
  ] = await Promise.all([
    Quiz.countDocuments(quizScope),
    Quiz.countDocuments({ ...quizScope, isPublished: true }),
    Quiz.countDocuments({
      ...quizScope,
      isPublished: true,
      startTime: { $lte: now },
      endTime: { $gte: now }
    }),
    QuizAttempt.countDocuments(attemptScope),
    QuizAttempt.countDocuments({ ...attemptScope, status: 'in-progress' }),
    Result.countDocuments(resultScope),
    Violation.countDocuments(violationScope),
    Result.aggregate([{ $match: resultScope }, { $group: { _id: null, avgPercentage: { $avg: '$percentage' } } }]),
    Result.countDocuments({ ...resultScope, passed: true }),
    Result.find(resultScope)
      .populate('student', 'name email studentId rollNumber department')
      .populate('quiz', 'title subject subjectName subjectCode')
      .sort({ submittedAt: -1 })
      .limit(8)
      .lean(),
    Result.aggregate([
      { $match: resultScope },
      {
        $group: {
          _id: '$quiz',
          attempts: { $sum: 1 },
          averagePercentage: { $avg: '$percentage' },
          passCount: { $sum: { $cond: ['$passed', 1, 0] } }
        }
      },
      {
        $lookup: {
          from: 'quizzes',
          localField: '_id',
          foreignField: '_id',
          as: 'quiz'
        }
      },
      { $unwind: '$quiz' },
      {
        $project: {
          _id: 0,
          quizId: '$_id',
          title: '$quiz.title',
          subject: '$quiz.subject',
          subjectName: { $ifNull: ['$quiz.subjectName', '$quiz.subject'] },
          subjectCode: '$quiz.subjectCode',
          attempts: 1,
          averagePercentage: { $round: ['$averagePercentage', 2] },
          passRate: {
            $round: [{ $multiply: [{ $divide: ['$passCount', '$attempts'] }, 100] }, 2]
          }
        }
      },
      { $sort: { attempts: -1 } },
      { $limit: 8 }
    ]),
    Result.aggregate([
      { $match: resultScope },
      {
        $group: {
          _id: '$student',
          attempts: { $sum: 1 },
          averagePercentage: { $avg: '$percentage' },
          bestPercentage: { $max: '$percentage' },
          passed: { $sum: { $cond: ['$passed', 1, 0] } }
        }
      },
      {
        $lookup: {
          from: 'users',
          localField: '_id',
          foreignField: '_id',
          as: 'student'
        }
      },
      { $unwind: '$student' },
      {
        $project: {
          _id: 0,
          studentId: '$_id',
          name: '$student.name',
          email: '$student.email',
          rollNumber: '$student.rollNumber',
          department: '$student.department',
          attempts: 1,
          averagePercentage: { $round: ['$averagePercentage', 2] },
          bestPercentage: { $round: ['$bestPercentage', 2] },
          passed: 1
        }
      },
      { $sort: { averagePercentage: -1, attempts: -1 } },
      { $limit: 5 }
    ]),
    QuizAttempt.aggregate([
      { $match: { ...attemptScope, createdAt: { $gte: sevenDaysAgo } } },
      {
        $group: {
          _id: { $dateToString: { format: '%Y-%m-%d', date: '$createdAt' } },
          attempts: { $sum: 1 }
        }
      },
      { $sort: { _id: 1 } }
    ]),
    Violation.aggregate([
      { $match: violationScope },
      { $group: { _id: '$type', count: { $sum: 1 } } },
      { $sort: { count: -1 } }
    ]),
    User.countDocuments({ role: 'student' }),
    isAdmin ? [] : Result.distinct('student', resultScope)
  ]);

  const totalStudents = isAdmin ? allStudentCount : scopedStudents.length;
  const subjectRows = await Quiz.aggregate([
    { $match: { ...quizScope, subjectCode: { $ne: null, $ne: '' } } },
    {
      $group: {
        _id: '$subjectCode',
        subjectName: { $first: '$subjectName' },
        subjectCode: { $first: '$subjectCode' }
      }
    },
    { $project: { _id: 0, subjectCode: 1, subjectName: 1 } },
    { $sort: { subjectName: 1 } }
  ]);

  const totalSubjects = isAdmin
    ? (await Quiz.distinct('subjectCode', { subjectCode: { $ne: null } })).length
    : req.user.subjectCode
      ? 1
      : 0;
  const averagePercentage = averageAgg[0]?.avgPercentage || 0;

  const trendMap = new Map(attemptTrendRaw.map((item) => [item._id, item.attempts]));
  const attemptTrend = [];
  for (let index = 0; index < 7; index += 1) {
    const date = new Date(sevenDaysAgo);
    date.setDate(sevenDaysAgo.getDate() + index);
    const key = dayKey(date);
    attemptTrend.push({ date: key, attempts: trendMap.get(key) || 0 });
  }

  const recentQuizzes = await Quiz.find(quizScope)
    .populate('createdBy', 'name')
    .sort({ createdAt: -1 })
    .limit(5);

  res.json({
    success: true,
    data: {
      teacher: {
        subjectName: req.user.subjectName,
        subjectCode: req.user.subjectCode,
        department: req.user.department
      },
      stats: {
        totalStudents,
        totalSubjects,
        totalQuizzes,
        publishedQuizzes,
        activeQuizzes,
        totalAttempts,
        activeAttempts,
        totalResults,
        totalViolations,
        averagePercentage: Number(averagePercentage.toFixed(2)),
        passRate: totalResults ? Number(((passCount / totalResults) * 100).toFixed(2)) : 0,
        passCount
      },
      recentResults: recentResults.map((result) => ({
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
        subjectName: result.subjectName || result.quiz?.subjectName || result.quiz?.subject,
        subjectCode: result.subjectCode || result.quiz?.subjectCode,
        examTitle: result.examTitle || result.quiz?.title,
        quiz: result.quiz
          ? {
              id: result.quiz._id.toString(),
              title: result.quiz.title,
              subject: result.quiz.subject,
              subjectName: result.quiz.subjectName || result.quiz.subject,
              subjectCode: result.quiz.subjectCode
            }
          : null,
        score: result.score,
        totalMarks: result.totalMarks,
        percentage: result.percentage,
        passed: result.passed,
        violationCount: result.violationCount,
        submittedAt: result.submittedAt
      })),
      quizPerformance,
      topStudents,
      subjects: subjectRows,
      attemptTrend,
      violationSummary: violationSummary.map((item) => ({ type: item._id, count: item.count })),
      recentQuizzes: recentQuizzes.map((quiz) => serializeQuiz(quiz))
    }
  });
});

export const getTopStudents = asyncHandler(async (req, res) => {
  const isAdmin = req.user.role === 'admin';
  const quizScope = isAdmin ? {} : { createdBy: req.user._id };
  const ownedQuizIds = isAdmin ? null : await Quiz.find(quizScope).distinct('_id');
  const resultScope = isAdmin ? {} : { quiz: { $in: ownedQuizIds } };

  const { subject } = req.query;
  const match = { ...resultScope };
  if (subject) {
    const escaped = String(subject).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const regex = new RegExp(`^${escaped}$`, 'i');
    match.$or = [
      { subjectCode: regex },
      { subjectName: regex }
    ];
  }

  const rows = await Result.aggregate([
    { $match: match },
    {
      $group: {
        _id: '$student',
        attempts: { $sum: 1 },
        averagePercentage: { $avg: '$percentage' },
        bestPercentage: { $max: '$percentage' }
      }
    },
    {
      $lookup: {
        from: 'users',
        localField: '_id',
        foreignField: '_id',
        as: 'student'
      }
    },
    { $unwind: '$student' },
    {
      $project: {
        _id: 0,
        studentId: '$_id',
        name: '$student.name',
        email: '$student.email',
        rollNumber: '$student.rollNumber',
        department: '$student.department',
        attempts: 1,
        averagePercentage: { $round: ['$averagePercentage', 2] },
        bestPercentage: { $round: ['$bestPercentage', 2] }
      }
    },
    { $sort: { averagePercentage: -1, attempts: -1, name: 1 } }
  ]);

  res.json({
    success: true,
    data: {
      topStudents: rows,
      subject: subject || null
    }
  });
});
