import fs from 'fs/promises';
import path from 'path';
import Quiz from '../models/Quiz.js';
import Question from '../models/Question.js';
import QuizAttempt from '../models/QuizAttempt.js';
import QuestionExtraction from '../models/QuestionExtraction.js';
import ApiError from '../utils/ApiError.js';
import asyncHandler from '../utils/asyncHandler.js';
import { pdfDir } from '../middleware/upload.js';
import {
  serializeExtraction,
  serializeQuestion,
  serializeQuiz
} from '../utils/serializers.js';
import { runExtractionJob } from '../services/pdfExtractionService.js';
import { removeStoredPdf } from './quizController.js';

async function loadOwnedQuiz(quizId, user) {
  const quiz = await Quiz.findById(quizId);
  if (!quiz) throw new ApiError(404, 'Quiz not found');

  const creatorId = quiz.createdBy?._id || quiz.createdBy;
  if (user.role !== 'admin' && creatorId?.toString() !== user._id.toString()) {
    throw new ApiError(403, 'You can only manage quizzes that you created.');
  }

  return quiz;
}

function getUploadedFiles(req) {
  return {
    questionPdf: req.files?.pdf?.[0] || null,
    answerKeyPdf: req.files?.answerKeyPdf?.[0] || null
  };
}

async function removeUploadedFiles(files = []) {
  await Promise.all(
    files
      .filter((file) => file?.path)
      .map((file) => fs.unlink(file.path).catch(() => {}))
  );
}

async function loadExtraction(quiz, extractionId) {
  const id = extractionId || quiz.latestExtraction;
  if (!id) throw new ApiError(404, 'No question extraction was found for this quiz.');

  const extraction = await QuestionExtraction.findOne({ _id: id, quiz: quiz._id });
  if (!extraction) throw new ApiError(404, 'Question extraction not found.');
  return extraction;
}

function normalizeQuestions(input) {
  if (!Array.isArray(input) || input.length === 0) {
    throw new ApiError(422, 'There are no extracted questions to validate.');
  }

  const details = [];
  const questions = [];

  input.forEach((item, index) => {
    const number = Number(item?.number) || index + 1;
    const text = String(item?.text || '').trim();
    const rawOptions = Array.isArray(item?.options) ? item.options : [];
    const options = rawOptions.map((option) =>
      String(typeof option === 'string' ? option : option?.text || '').trim()
    );
    const correctOptionIndex = item?.correctOptionIndex;
    const explanation = String(item?.explanation || '').trim();
    const before = details.length;

    if (!text) {
      details.push({ field: `questions[${index}].text`, message: `Question ${number} is missing its text.` });
    } else if (text.length > 2000) {
      details.push({ field: `questions[${index}].text`, message: `Question ${number} exceeds 2000 characters.` });
    }

    if (options.length < 2) {
      details.push({
        field: `questions[${index}].options`,
        message: `Question ${number} needs at least 2 options.`
      });
    } else if (options.length > 6) {
      details.push({
        field: `questions[${index}].options`,
        message: `Question ${number} cannot have more than 6 options.`
      });
    }

    options.forEach((option, optionIndex) => {
      if (!option) {
        details.push({
          field: `questions[${index}].options[${optionIndex}]`,
          message: `Question ${number}, option ${'ABCDEF'[optionIndex] || optionIndex + 1} is empty.`
        });
      } else if (option.length > 500) {
        details.push({
          field: `questions[${index}].options[${optionIndex}]`,
          message: `Question ${number}, option ${'ABCDEF'[optionIndex] || optionIndex + 1} exceeds 500 characters.`
        });
      }
    });

    if (
      !Number.isInteger(correctOptionIndex) ||
      correctOptionIndex < 0 ||
      correctOptionIndex >= options.length
    ) {
      details.push({
        field: `questions[${index}].correctOptionIndex`,
        message: `Question ${number} needs a valid correct answer.`
      });
    }

    if (explanation.length > 2000) {
      details.push({
        field: `questions[${index}].explanation`,
        message: `Question ${number}'s explanation exceeds 2000 characters.`
      });
    }

    if (details.length === before) {
      questions.push({
        number,
        text,
        options: options.map((option) => ({ text: option })),
        correctOptionIndex,
        explanation
      });
    }
  });

  if (details.length > 0) {
    throw new ApiError(422, 'Please fix the extracted questions before validating.', details);
  }

  return questions;
}

export const startExtraction = asyncHandler(async (req, res) => {
  const quiz = await loadOwnedQuiz(req.params.id, req.user);
  const { questionPdf, answerKeyPdf } = getUploadedFiles(req);
  const uploads = [questionPdf, answerKeyPdf];

  const running = await QuestionExtraction.findOne({ quiz: quiz._id, status: 'processing' });
  if (running) {
    await removeUploadedFiles(uploads);
    throw new ApiError(409, 'A PDF extraction is already running for this quiz. Please wait for it to finish.');
  }

  let filePath;
  let fileName;

  if (questionPdf) {
    await removeStoredPdf(quiz);
    quiz.pdfUrl = `/uploads/pdfs/${questionPdf.filename}`;
    quiz.pdfFileName = questionPdf.filename;
    quiz.pdfOriginalName = questionPdf.originalname;
    quiz.pdfUploadedAt = new Date();
    await quiz.save();

    filePath = questionPdf.path;
    fileName = questionPdf.originalname;
  } else if (quiz.pdfFileName) {
    filePath = path.join(pdfDir, path.basename(quiz.pdfFileName));
    fileName = quiz.pdfOriginalName || quiz.pdfFileName;
  } else {
    await removeUploadedFiles(uploads);
    throw new ApiError(
      400,
      'Upload a question PDF (or attach one to this quiz) before extracting questions.'
    );
  }

  try {
    await fs.access(filePath);
    if (answerKeyPdf) await fs.access(answerKeyPdf.path);
  } catch {
    await removeUploadedFiles(uploads);
    throw new ApiError(400, 'An uploaded PDF could not be found. Please upload it again.');
  }

  const extraction = await QuestionExtraction.create({
    quiz: quiz._id,
    createdBy: req.user._id,
    status: 'processing',
    fileName,
    filePath,
    pages: 0,
    answerKeyFileName: answerKeyPdf?.originalname,
    answerKeyFilePath: answerKeyPdf?.path,
    answerKeyPages: 0
  });

  quiz.extractionStatus = 'processing';
  quiz.extractionValidated = false;
  quiz.latestExtraction = extraction._id;
  await quiz.save();

  setImmediate(() => {
    runExtractionJob(extraction._id).catch((error) => {
      console.error('[PDF extraction] Unhandled failure:', error);
    });
  });

  res.status(202).json({
    success: true,
    message: answerKeyPdf
      ? 'Question PDF and answer key uploaded. Extracting and matching answers now.'
      : 'PDF uploaded. Extracting questions now.',
    data: {
      quiz: serializeQuiz(quiz),
      extraction: serializeExtraction(extraction)
    }
  });
});

export const getLatestExtraction = asyncHandler(async (req, res) => {
  const quiz = await loadOwnedQuiz(req.params.id, req.user);
  const extraction = await QuestionExtraction.findOne({ quiz: quiz._id }).sort({ createdAt: -1 });

  res.json({
    success: true,
    data: {
      quiz: serializeQuiz(quiz),
      extraction: extraction ? serializeExtraction(extraction) : null
    }
  });
});

export const getExtraction = asyncHandler(async (req, res) => {
  const quiz = await loadOwnedQuiz(req.params.id, req.user);
  const extraction = await loadExtraction(quiz, req.params.extractionId);

  res.json({
    success: true,
    data: {
      quiz: serializeQuiz(quiz),
      extraction: serializeExtraction(extraction)
    }
  });
});

export const validateExtraction = asyncHandler(async (req, res) => {
  const quiz = await loadOwnedQuiz(req.params.id, req.user);
  const extraction = await loadExtraction(quiz, req.body.extractionId);

  if (extraction.status === 'processing') {
    throw new ApiError(409, 'Extraction is still running. Wait for it to finish before validating.');
  }

  if (extraction.status === 'failed') {
    throw new ApiError(400, 'This extraction failed. Upload the PDF again to retry.');
  }

  const sourceQuestions =
    Array.isArray(req.body.questions) && req.body.questions.length > 0
      ? req.body.questions
      : extraction.questions;

  const questions = normalizeQuestions(sourceQuestions);
  const existingCount = await Question.countDocuments({ quiz: quiz._id });

  if (existingCount > 0) {
    if (!req.body.replaceExisting) {
      throw new ApiError(
        409,
        'This quiz already has questions. Confirm that you want to replace them with the extracted set.',
        { existingCount }
      );
    }

    const attemptCount = await QuizAttempt.countDocuments({ quiz: quiz._id });
    if (attemptCount > 0) {
      throw new ApiError(
        409,
        'Questions cannot be replaced after students have started attempts on this quiz.'
      );
    }

    await Question.deleteMany({ quiz: quiz._id });
  }

  const created = await Question.insertMany(
    questions.map((question, index) => ({
      quiz: quiz._id,
      text: question.text,
      options: question.options,
      correctOptionIndex: question.correctOptionIndex,
      explanation: question.explanation,
      order: index
    }))
  );

  extraction.status = 'validated';
  extraction.questions = questions;
  extraction.validatedAt = new Date();
  extraction.importedQuestionIds = created.map((question) => question._id);
  const currentStats = extraction.stats?.toObject
    ? extraction.stats.toObject()
    : extraction.stats;
  extraction.stats = {
    ...currentStats,
    questionCount: created.length,
    answeredCount: created.length,
    warningsCount: 0
  };
  await extraction.save();

  quiz.questionsCount = created.length;
  quiz.extractionStatus = 'validated';
  quiz.extractionValidated = true;
  quiz.latestExtraction = extraction._id;
  await quiz.save();

  res.json({
    success: true,
    message: `${created.length} extracted question${created.length === 1 ? '' : 's'} validated and added to the quiz.`,
    data: {
      quiz: serializeQuiz(quiz),
      extraction: serializeExtraction(extraction),
      questions: created.map((question) => serializeQuestion(question))
    }
  });
});
