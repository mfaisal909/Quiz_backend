import Question from '../models/Question.js';
import Quiz from '../models/Quiz.js';
import ApiError from '../utils/ApiError.js';
import asyncHandler from '../utils/asyncHandler.js';
import { serializeQuestion } from '../utils/serializers.js';

async function loadOwnedQuiz(quizId, user) {
  const quiz = await Quiz.findById(quizId);
  if (!quiz) throw new ApiError(404, 'Quiz not found');
  if (quiz.createdBy.toString() !== user._id.toString()) {
    throw new ApiError(403, 'You can only manage questions for quizzes that you created.');
  }
  return quiz;
}

async function refreshQuestionCount(quizId) {
  const count = await Question.countDocuments({ quiz: quizId });
  const quiz = await Quiz.findById(quizId);
  if (quiz) {
    quiz.questionsCount = count;
    if (count === 0 && quiz.isPublished) quiz.isPublished = false;
    await quiz.save();
  }
  return count;
}

export const listQuestions = asyncHandler(async (req, res) => {
  const quiz = await loadOwnedQuiz(req.params.quizId, req.user);
  const questions = await Question.find({ quiz: quiz._id }).sort({ order: 1, createdAt: 1 });

  res.json({
    success: true,
    data: {
      quiz: { id: quiz._id.toString(), title: quiz.title, subject: quiz.subject },
      questions: questions.map(serializeQuestion)
    }
  });
});

export const createQuestion = asyncHandler(async (req, res) => {
  const quiz = await loadOwnedQuiz(req.params.quizId, req.user);
  const { text, options, correctOptionIndex, explanation } = req.body;

  const count = await Question.countDocuments({ quiz: quiz._id });
  const question = await Question.create({
    quiz: quiz._id,
    text,
    options: options.map((option) => ({ text: typeof option === 'string' ? option : option.text })),
    correctOptionIndex,
    explanation,
    order: count
  });

  await refreshQuestionCount(quiz._id);

  res.status(201).json({
    success: true,
    message: 'Question added successfully.',
    data: { question: serializeQuestion(question) }
  });
});

export const updateQuestion = asyncHandler(async (req, res) => {
  const question = await Question.findById(req.params.id);
  if (!question) throw new ApiError(404, 'Question not found');
  const quiz = await loadOwnedQuiz(question.quiz, req.user);

  const { text, options, correctOptionIndex, explanation } = req.body;
  if (text !== undefined) question.text = text;
  if (options !== undefined) {
    question.options = options.map((option) => ({
      text: typeof option === 'string' ? option : option.text
    }));
  }
  if (correctOptionIndex !== undefined) question.correctOptionIndex = correctOptionIndex;
  if (explanation !== undefined) question.explanation = explanation;

  await question.save();
  await refreshQuestionCount(quiz._id);

  res.json({
    success: true,
    message: 'Question updated successfully.',
    data: { question: serializeQuestion(question) }
  });
});

export const deleteQuestion = asyncHandler(async (req, res) => {
  const question = await Question.findById(req.params.id);
  if (!question) throw new ApiError(404, 'Question not found');
  const quiz = await loadOwnedQuiz(question.quiz, req.user);

  await Question.findByIdAndDelete(question._id);
  const remaining = await refreshQuestionCount(quiz._id);

  res.json({
    success: true,
    message: 'Question deleted successfully.',
    data: { remaining }
  });
});
