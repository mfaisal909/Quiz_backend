import { Router } from 'express';
import { body } from 'express-validator';
import {
  createQuiz,
  deleteQuiz,
  deleteQuizPdf,
  getQuiz,
  getQuizAttemptHistory,
  getQuizStatistics,
  getStudentListStatus,
  getStudentSearchOptions,
  listAvailableQuizzes,
  listAuthorizedStudents,
  listStudentSubjects,
  listQuizzes,
  addAuthorizedStudent,
  confirmStudentList,
  extractStudentList,
  removeAuthorizedStudent,
  searchStudentQuizzes,
  togglePublish,
  updateQuiz,
  uploadAuthorizedStudents,
  uploadQuizPdf,
  uploadStudentListPdf as uploadStudentListPdfController,
  verifyStudentRollNumber
} from '../controllers/quizController.js';
import {
  getExtraction,
  getLatestExtraction,
  startExtraction,
  validateExtraction
} from '../controllers/pdfExtractionController.js';
import { createQuestion, listQuestions } from '../controllers/questionController.js';
import { startAttempt, submitAttempt } from '../controllers/attemptController.js';
import { submitExamInformation } from '../controllers/examInformationController.js';
import { authenticate, authorize, authorizeTeacher } from '../middleware/auth.js';
import { uploadExtractionPdfs, uploadPdf, uploadAuthorizedStudentsFile, uploadStudentListPdf as uploadStudentListPdfMiddleware } from '../middleware/upload.js';
import { validate } from '../middleware/validate.js';

const router = Router();

router.use(authenticate);

const quizCreateValidators = [
  body('title').trim().notEmpty().withMessage('Title is required').isLength({ max: 150 }),
  body('subject').trim().notEmpty().withMessage('Subject is required').isLength({ max: 100 }),
  body('subjectName').trim().notEmpty().withMessage('Subject name is required').isLength({ max: 120 }),
  body('university').trim().notEmpty().withMessage('University is required').isLength({ max: 120 }),
  body('department').trim().notEmpty().withMessage('Department is required').isLength({ max: 120 }),
  body('class').trim().notEmpty().withMessage('Academic year / class is required').isLength({ max: 120 }),
  body('semester').trim().notEmpty().withMessage('Semester is required').isLength({ max: 40 }),
  body('section').trim().notEmpty().withMessage('Section is required').isLength({ max: 40 }),
  body('subjectCode')
    .optional({ values: 'falsy' })
    .trim()
    .matches(/^[A-Za-z]{2,12}-\d{2,4}$/)
    .withMessage('Subject code must look like DBMS-301'),
  body('description').optional({ values: 'null' }).trim().isLength({ max: 2000 }),
  body('durationMinutes')
    .isInt({ min: 1, max: 600 })
    .withMessage('Duration must be between 1 and 600 minutes'),
  body('totalMarks').isFloat({ min: 1 }).withMessage('Total marks must be at least 1'),
  body('passingMarks').isFloat({ min: 0 }).withMessage('Passing marks cannot be negative'),
  body('startTime').isISO8601().withMessage('Valid start time is required'),
  body('endTime').isISO8601().withMessage('Valid end time is required'),
  body('maxViolations').optional().isInt({ min: 0, max: 20 }),
  body('attemptsAllowed').optional().isInt({ min: 1, max: 10 }),
  body('negativeMarkValue').optional().isFloat({ min: 0 }),
  body('shuffleQuestions').optional().isBoolean(),
  body('shuffleOptions').optional().isBoolean(),
  body('negativeMarking').optional().isBoolean(),
  body('showCorrectAnswers').optional().isBoolean(),
  body('instructions').optional({ values: 'null' }).trim().isLength({ max: 2000 }),
  body('rollNumberStart').optional({ values: 'falsy' }).trim().isLength({ max: 40 }),
  body('rollNumberEnd').optional({ values: 'falsy' }).trim().isLength({ max: 40 })
];

const questionValidators = [
  body('text').trim().notEmpty().withMessage('Question text is required').isLength({ max: 2000 }),
  body('options').custom((options) => {
    if (!Array.isArray(options) || options.length < 2 || options.length > 6) {
      throw new Error('Provide between 2 and 6 options');
    }
    const texts = options.map((option) => (typeof option === 'string' ? option : option?.text));
    if (texts.some((text) => typeof text !== 'string' || !text.trim())) {
      throw new Error('Every option must have text');
    }
    return true;
  }),
  body('correctOptionIndex').isInt({ min: 0 }).withMessage('A correct option is required'),
  body('explanation').optional({ values: 'null' }).trim().isLength({ max: 2000 })
];

const examInformationValidators = [
  body('fullName').trim().notEmpty().withMessage('Full name is required').isLength({ max: 100 }),
  body('rollNumber').trim().notEmpty().withMessage('Roll number is required').isLength({ max: 40 }),
  body('department').trim().notEmpty().withMessage('Department is required').isLength({ max: 120 }),
  body('subjectName').trim().notEmpty().withMessage('Subject name is required').isLength({ max: 120 }),
  body('subjectCode')
    .trim()
    .notEmpty()
    .withMessage('Subject code is required')
    .matches(/^[A-Za-z]{2,12}-\d{2,4}$/)
    .withMessage('Subject code must look like DBMS-301'),
  body('examTitle').trim().notEmpty().withMessage('Exam title is required').isLength({ max: 150 })
];

router.get('/', listQuizzes);
router.post('/', authorizeTeacher, quizCreateValidators, validate, createQuiz);

router.get('/student/available', authorize('student'), listAvailableQuizzes);
router.get('/student/subjects', authorize('student'), listStudentSubjects);
router.get('/student/search-options', authorize('student'), getStudentSearchOptions);
router.post(
  '/student/search',
  authorize('student'),
  [
    body('semester').trim().notEmpty().withMessage('Semester is required').isLength({ max: 40 }),
    body('section').trim().notEmpty().withMessage('Section is required').isLength({ max: 40 }),
    body('subjectName').trim().notEmpty().withMessage('Subject name is required').isLength({ max: 120 }),
    body('teacherName').trim().notEmpty().withMessage('Teacher name is required').isLength({ max: 120 }),
    body('rollNumber').trim().notEmpty().withMessage('Roll number is required').isLength({ max: 40 })
  ],
  validate,
  searchStudentQuizzes
);
router.get('/teacher/my-quizzes', authorizeTeacher, listQuizzes);
router.post('/create', authorizeTeacher, quizCreateValidators, validate, createQuiz);
router.patch('/publish/:id', authorizeTeacher, togglePublish);
router.post('/attempt/start/:quizId', authorize('student'), startAttempt);
router.post('/attempt/submit/:id', authorize('student'), submitAttempt);

router.get('/:id', getQuiz);
router.put(
  '/:id',
  authorizeTeacher,
  [
    body('title').optional().trim().notEmpty().isLength({ max: 150 }),
    body('subject').optional().trim().notEmpty().isLength({ max: 100 }),
    body('subjectName').optional({ values: 'falsy' }).trim().isLength({ max: 120 }),
    body('subjectCode')
      .optional({ values: 'falsy' })
      .trim()
      .matches(/^[A-Za-z]{2,12}-\d{2,4}$/)
      .withMessage('Subject code must look like DBMS-301'),
    body('durationMinutes').optional().isInt({ min: 1, max: 600 }),
    body('totalMarks').optional().isFloat({ min: 1 }),
    body('passingMarks').optional().isFloat({ min: 0 }),
    body('startTime').optional().isISO8601(),
    body('endTime').optional().isISO8601(),
    body('maxViolations').optional().isInt({ min: 0, max: 20 }),
    body('attemptsAllowed').optional().isInt({ min: 1, max: 10 }),
    body('negativeMarkValue').optional().isFloat({ min: 0 }),
    body('isPublished').optional().isBoolean(),
    body('rollNumberStart').optional({ values: 'falsy' }).trim().isLength({ max: 40 }),
    body('rollNumberEnd').optional({ values: 'falsy' }).trim().isLength({ max: 40 })
  ],
  validate,
  updateQuiz
);
router.delete('/:id', authorizeTeacher, deleteQuiz);
router.patch('/:id/publish', authorizeTeacher, togglePublish);
router.get('/:id/statistics', authorizeTeacher, getQuizStatistics);

router.get('/:quizId/questions', authorizeTeacher, listQuestions);
router.post('/:quizId/questions', authorizeTeacher, questionValidators, validate, createQuestion);

router.post('/:id/pdf', authorizeTeacher, uploadPdf, uploadQuizPdf);
router.delete('/:id/pdf', authorizeTeacher, deleteQuizPdf);

router.post('/:id/extract-questions', authorizeTeacher, uploadExtractionPdfs, startExtraction);
router.get('/:id/extraction', authorizeTeacher, getLatestExtraction);
router.get('/:id/extraction/:extractionId', authorizeTeacher, getExtraction);
router.post('/:id/extraction/validate', authorizeTeacher, validateExtraction);

router.post('/:quizId/exam-info', authorize('student'), examInformationValidators, validate, submitExamInformation);
router.post('/:quizId/start', authorize('student'), startAttempt);

// Student roll number verification (student accessible)
router.get('/:quizId/verify-roll-number', authorize('student'), verifyStudentRollNumber);

// Authorized student management per quiz (teacher only)
router.get('/:id/authorized-students', authorizeTeacher, listAuthorizedStudents);
router.post('/:id/authorized-students', authorizeTeacher, addAuthorizedStudent);
router.post('/:id/authorized-students/upload', authorizeTeacher, uploadAuthorizedStudentsFile, uploadAuthorizedStudents);
router.delete('/:id/authorized-students/:studentId', authorizeTeacher, removeAuthorizedStudent);

// Student list PDF management per quiz (teacher only)
router.post('/:id/student-list/upload', authorizeTeacher, uploadStudentListPdfMiddleware, uploadStudentListPdfController);
router.post('/:id/student-list/extract', authorizeTeacher, extractStudentList);
router.post('/:id/student-list/confirm', authorizeTeacher, confirmStudentList);
router.get('/:id/student-list/status', authorizeTeacher, getStudentListStatus);

// Attempt history with reset (teacher only)
router.get('/:id/attempt-history', authorizeTeacher, getQuizAttemptHistory);

export default router;
