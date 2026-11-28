import QuizAttempt from '../models/QuizAttempt.js';
import Result from '../models/Result.js';
import ApiError from '../utils/ApiError.js';

function round(value, digits = 2) {
  const factor = 10 ** digits;
  return Math.round((value + Number.EPSILON) * factor) / factor;
}

async function createResultFromAttempt(attempt) {
  const totalQuestions = attempt.questionSet.length;
  if (totalQuestions === 0) {
    throw new ApiError(400, 'This attempt has no questions and cannot be graded.');
  }

  const marksPerQuestion = attempt.totalMarks / totalQuestions;
  const answerMap = new Map(
    attempt.answers.map((answer) => [answer.question.toString(), answer.selectedOptionIndex])
  );

  let correctCount = 0;
  let wrongCount = 0;
  let unansweredCount = 0;
  let rawScore = 0;

  const breakdown = attempt.questionSet.map((question) => {
    const selected = answerMap.has(question.question.toString())
      ? answerMap.get(question.question.toString())
      : null;
    const isAnswered = selected !== null && selected !== undefined;
    const isCorrect = isAnswered && selected === question.correctOptionIndex;

    let marksAwarded = 0;
    if (isCorrect) {
      correctCount += 1;
      marksAwarded = marksPerQuestion;
    } else if (isAnswered) {
      wrongCount += 1;
      marksAwarded = -(attempt.negativeMarkValue || 0);
    } else {
      unansweredCount += 1;
    }

    rawScore += marksAwarded;

    return {
      question: question.question,
      questionText: question.text,
      options: question.options,
      correctOptionIndex: question.correctOptionIndex,
      selectedOptionIndex: isAnswered ? selected : null,
      isCorrect,
      marksAwarded: round(marksAwarded),
      explanation: question.explanation
    };
  });

  const score = round(Math.max(0, rawScore));
  const totalMarks = round(attempt.totalMarks);
  const percentage = totalMarks > 0 ? round((score / totalMarks) * 100) : 0;
  const passed = score >= attempt.passingMarks;
  const submittedAt = attempt.submittedAt || new Date();
  const durationSeconds = Math.max(0, Math.floor((submittedAt.getTime() - attempt.startedAt.getTime()) / 1000));

  const result = await Result.create({
    student: attempt.student,
    quiz: attempt.quiz,
    attempt: attempt._id,
    examInformation: attempt.examInformation,
    studentName: attempt.studentName,
    rollNumber: attempt.rollNumber,
    department: attempt.department,
    subjectName: attempt.subjectName,
    subjectCode: attempt.subjectCode,
    examTitle: attempt.examTitle,
    score,
    totalMarks,
    percentage,
    passed,
    correctCount,
    wrongCount,
    unansweredCount,
    violationCount: attempt.violationsCount,
    submittedAt,
    timeTakenSeconds: durationSeconds,
    showCorrectAnswers: attempt.showCorrectAnswers,
    breakdown
  });

  return result;
}

export async function finalizeAttempt({ attemptId, autoSubmitted = false }) {
  const attempt = await QuizAttempt.findById(attemptId);
  if (!attempt) {
    throw new ApiError(404, 'Attempt not found');
  }

  if (attempt.status !== 'in-progress') {
    const existing = await Result.findOne({ attempt: attempt._id });
    if (existing) return { result: existing, alreadySubmitted: true };

    const recovered = await createResultFromAttempt(attempt);
    attempt.resultId = recovered._id;
    await attempt.save();
    return { result: recovered, alreadySubmitted: true };
  }

  const status = autoSubmitted ? 'auto-submitted' : 'submitted';
  const claimed = await QuizAttempt.findOneAndUpdate(
    { _id: attempt._id, status: 'in-progress' },
    { $set: { status, submittedAt: new Date(), lastSavedAt: new Date() } },
    { new: true }
  );

  if (!claimed) {
    for (let index = 0; index < 8; index += 1) {
      const existing = await Result.findOne({ attempt: attempt._id });
      if (existing) return { result: existing, alreadySubmitted: true };
      await new Promise((resolve) => setTimeout(resolve, 75));
    }
    throw new ApiError(409, 'This attempt is already being submitted.');
  }

  try {
    const result = await createResultFromAttempt(claimed);
    claimed.resultId = result._id;
    await claimed.save();
    return { result, alreadySubmitted: false };
  } catch (error) {
    if (error.code === 11000) {
      const existing = await Result.findOne({ attempt: attempt._id });
      if (existing) return { result: existing, alreadySubmitted: true };
    }
    throw error;
  }
}
