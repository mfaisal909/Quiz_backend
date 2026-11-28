export function serializeUser(user) {
  if (!user) return null;
  const raw = user.toObject ? user.toObject() : user;
  delete raw.password;
  return {
    id: raw._id.toString(),
    name: raw.name,
    email: raw.email,
    role: raw.role,
    studentId: raw.studentId,
    rollNumber: raw.rollNumber,
    university: raw.university,
    department: raw.department,
    teacherName: raw.teacherName,
    class: raw.class,
    semester: raw.semester,
    section: raw.section,
    subjectName: raw.subjectName,
    subjectCode: raw.subjectCode,
    isActive: raw.isActive,
    lastLoginAt: raw.lastLoginAt,
    createdAt: raw.createdAt
  };
}

export function getAvailability(quiz) {
  const now = Date.now();
  if (!quiz.isPublished) return 'draft';
  if (now < new Date(quiz.startTime).getTime()) return 'upcoming';
  if (now > new Date(quiz.endTime).getTime()) return 'ended';
  return 'active';
}

export function serializeQuiz(quiz, extras = {}) {
  const { ...rest } = extras;
  const raw = quiz.toObject ? quiz.toObject() : quiz;
  const creator = raw.createdBy && raw.createdBy.name ? raw.createdBy : null;
  return {
    id: raw._id.toString(),
    title: raw.title,
    description: raw.description,
    subject: raw.subject,
    subjectName: raw.subjectName || raw.subject || creator?.subjectName,
    subjectCode: raw.subjectCode || creator?.subjectCode,
    university: raw.university || creator?.university,
    department: raw.department || creator?.department,
    class: raw.class || creator?.class,
    semester: raw.semester || creator?.semester,
    section: raw.section || creator?.section,
    rollNumberStart: raw.rollNumberStart,
    rollNumberEnd: raw.rollNumberEnd,
    rollNumberPrefix: raw.rollNumberPrefix,
    teacherName: creator?.name || null,
    createdBy: creator
      ? {
          id: creator._id.toString(),
          name: creator.name,
          subjectName: creator.subjectName,
          subjectCode: creator.subjectCode
        }
      : raw.createdBy?.toString(),
    durationMinutes: raw.durationMinutes,
    totalMarks: raw.totalMarks,
    passingMarks: raw.passingMarks,
    negativeMarking: raw.negativeMarking,
    negativeMarkValue: raw.negativeMarkValue,
    startTime: raw.startTime,
    endTime: raw.endTime,
    shuffleQuestions: raw.shuffleQuestions,
    shuffleOptions: raw.shuffleOptions,
    maxViolations: raw.maxViolations,
    attemptsAllowed: raw.attemptsAllowed,
    maxParticipants: raw.maxParticipants ?? 50,
    participantsCount: raw.participantsCount || 0,
    showCorrectAnswers: raw.showCorrectAnswers,
    isPublished: raw.isPublished,
    instructions: raw.instructions,
    pdfUrl: raw.pdfUrl,
    pdfOriginalName: raw.pdfOriginalName,
    pdfUploadedAt: raw.pdfUploadedAt,
    questionsCount: raw.questionsCount,
    extractionStatus: raw.extractionStatus || 'none',
    extractionValidated: Boolean(raw.extractionValidated),
    latestExtraction: raw.latestExtraction?.toString() || null,
    availability: getAvailability(raw),
    createdAt: raw.createdAt,
    updatedAt: raw.updatedAt,
    ...rest
  };
}

export function serializeQuestion(question) {
  const raw = question.toObject ? question.toObject() : question;
  return {
    id: raw._id.toString(),
    quiz: raw.quiz?.toString(),
    text: raw.text,
    options: raw.options.map((option, index) => ({ index, text: option.text })),
    correctOptionIndex: raw.correctOptionIndex,
    explanation: raw.explanation,
    order: raw.order,
    createdAt: raw.createdAt,
    updatedAt: raw.updatedAt
  };
}

export function serializeExtraction(extraction) {
  if (!extraction) return null;
  const raw = extraction.toObject ? extraction.toObject() : extraction;
  return {
    id: raw._id.toString(),
    quiz: raw.quiz?.toString(),
    status: raw.status,
    source: raw.source,
    fileName: raw.fileName,
    pages: raw.pages,
    answerKeyFileName: raw.answerKeyFileName,
    answerKeyPages: raw.answerKeyPages || 0,
    answerKeySource: raw.answerKeySource || raw.stats?.answerKeySource || null,
    progress: {
      current: raw.progress?.current || 0,
      total: raw.progress?.total || 0
    },
    stats: {
      questionCount: raw.stats?.questionCount || 0,
      answeredCount: raw.stats?.answeredCount || 0,
      answerKeyFound: Boolean(raw.stats?.answerKeyFound),
      answerKeySource: raw.stats?.answerKeySource || raw.answerKeySource || null,
      answerKeyAnswerCount: raw.stats?.answerKeyAnswerCount || 0,
      answerKeyMatchedCount: raw.stats?.answerKeyMatchedCount || 0,
      warningsCount: raw.stats?.warningsCount || 0
    },
    error: raw.error,
    validatedAt: raw.validatedAt,
    importedQuestionIds: (raw.importedQuestionIds || []).map((id) => id.toString()),
    questions: (raw.questions || []).map((question, index) => ({
      index,
      number: question.number || index + 1,
      text: question.text,
      options: (question.options || []).map((option, optionIndex) => ({
        index: optionIndex,
        text: option.text
      })),
      correctOptionIndex: question.correctOptionIndex,
      explanation: question.explanation,
      warnings: question.warnings || []
    })),
    createdAt: raw.createdAt,
    updatedAt: raw.updatedAt
  };
}

export function sanitizeAttempt(attempt) {
  const raw = attempt.toObject ? attempt.toObject() : attempt;
  const now = Date.now();
  return {
    id: raw._id.toString(),
    status: raw.status,
    student: raw.student?.toString(),
    quiz: raw.quiz?.toString(),
    startedAt: raw.startedAt,
    endsAt: raw.endsAt,
    submittedAt: raw.submittedAt,
    violationsCount: raw.violationsCount,
    maxViolations: raw.maxViolations,
    currentQuestionIndex: raw.currentQuestionIndex,
    totalMarks: raw.totalMarks,
    passingMarks: raw.passingMarks,
    remainingSeconds: Math.max(0, Math.floor((new Date(raw.endsAt).getTime() - now) / 1000)),
    examInformation: raw.examInformation?.toString(),
    examInfo: {
      fullName: raw.studentName,
      rollNumber: raw.rollNumber,
      department: raw.department,
      subjectName: raw.subjectName,
      subjectCode: raw.subjectCode,
      examTitle: raw.examTitle
    },
    quizMeta: raw.quizSnapshot,
    questions: raw.questionSet.map((question, index) => ({
      id: question.question.toString(),
      number: index + 1,
      text: question.text,
      options: question.optionOrder.map((originalIndex) => ({
        index: originalIndex,
        text: question.options[originalIndex]
      }))
    })),
    answers: raw.answers.map((answer) => ({
      questionId: answer.question.toString(),
      selectedOptionIndex: answer.selectedOptionIndex,
      answeredAt: answer.answeredAt
    }))
  };
}

export function serializeResult(
  result,
  { includeAnswers = true, includeExplanations = true } = {}
) {
  const raw = result.toObject ? result.toObject() : result;
  const base = {
    id: raw._id.toString(),
    student: raw.student?._id
      ? {
          id: raw.student._id.toString(),
          name: raw.student.name,
          email: raw.student.email,
          studentId: raw.student.studentId,
          rollNumber: raw.student.rollNumber,
          department: raw.student.department
        }
      : raw.student?.toString(),
    quiz: raw.quiz?._id
      ? {
          id: raw.quiz._id.toString(),
          title: raw.quiz.title,
          subject: raw.quiz.subject,
          subjectName: raw.quiz.subjectName || raw.quiz.subject,
          subjectCode: raw.quiz.subjectCode,
          passingMarks: raw.quiz.passingMarks,
          totalMarks: raw.quiz.totalMarks
        }
      : raw.quiz?.toString(),
    attempt: raw.attempt?.toString(),
    examInformation: raw.examInformation?.toString(),
    studentName: raw.studentName || raw.student?.name,
    rollNumber: raw.rollNumber || raw.student?.rollNumber || raw.student?.studentId,
    department: raw.department || raw.student?.department,
    subjectName: raw.subjectName || raw.quiz?.subjectName || raw.quiz?.subject,
    subjectCode: raw.subjectCode || raw.quiz?.subjectCode,
    examTitle: raw.examTitle || raw.quiz?.title,
    score: raw.score,
    totalMarks: raw.totalMarks,
    totalQuestions:
      raw.totalQuestions ??
      (raw.correctCount || 0) + (raw.wrongCount || 0) + (raw.unansweredCount || 0),
    percentage: raw.percentage,
    passed: raw.passed,
    correctCount: raw.correctCount,
    wrongCount: raw.wrongCount,
    unansweredCount: raw.unansweredCount,
    violationCount: raw.violationCount,
    submittedAt: raw.submittedAt,
    timeTakenSeconds: raw.timeTakenSeconds,
    showCorrectAnswers: raw.showCorrectAnswers
  };

  if (includeAnswers) {
    base.breakdown = (raw.breakdown || []).map((item) => ({
      questionId: item.question.toString(),
      questionText: item.questionText,
      options: item.options,
      correctOptionIndex: item.correctOptionIndex,
      selectedOptionIndex: item.selectedOptionIndex,
      isCorrect: item.isCorrect,
      marksAwarded: item.marksAwarded,
      explanation: includeExplanations ? item.explanation : undefined
    }));
  }

  return base;
}

export function serializeAttemptSummary(attempt) {
  const raw = attempt.toObject ? attempt.toObject() : attempt;
  return {
    id: raw._id.toString(),
    attemptNumber: raw.attemptNumber,
    status: raw.status,
    startedAt: raw.startedAt,
    endsAt: raw.endsAt,
    submittedAt: raw.submittedAt,
    violationsCount: raw.violationsCount,
    quiz: raw.quiz?._id
      ? {
          id: raw.quiz._id.toString(),
          title: raw.quiz.title,
          subject: raw.quiz.subject,
          subjectName: raw.quiz.subjectName || raw.quiz.subject,
          subjectCode: raw.quiz.subjectCode,
          totalMarks: raw.quiz.totalMarks,
          passingMarks: raw.quiz.passingMarks,
          showCorrectAnswers: raw.quiz.showCorrectAnswers
        }
      : raw.quiz?.toString(),
    student: raw.student?._id
      ? {
          id: raw.student._id.toString(),
          name: raw.student.name,
          email: raw.student.email,
          studentId: raw.student.studentId,
          rollNumber: raw.student.rollNumber,
          department: raw.student.department
        }
      : raw.student?.toString(),
    examInformation: raw.examInformation?.toString(),
    studentName: raw.studentName,
    rollNumber: raw.rollNumber,
    department: raw.department,
    subjectName: raw.subjectName,
    subjectCode: raw.subjectCode,
    examTitle: raw.examTitle,
    result: raw.result
      ? {
          id: raw.result._id.toString(),
          score: raw.result.score,
          totalMarks: raw.result.totalMarks,
          percentage: raw.result.percentage,
          passed: raw.result.passed,
          submittedAt: raw.result.submittedAt
        }
      : null
  };
}

export function serializeExamInformation(examInfo) {
  if (!examInfo) return null;
  const raw = examInfo.toObject ? examInfo.toObject() : examInfo;
  return {
    id: raw._id.toString(),
    student: raw.student?.toString(),
    quiz: raw.quiz?._id ? { id: raw.quiz._id.toString(), title: raw.quiz.title } : raw.quiz?.toString(),
    attempt: raw.attempt?.toString(),
    fullName: raw.fullName,
    rollNumber: raw.rollNumber,
    department: raw.department,
    subjectName: raw.subjectName,
    subjectCode: raw.subjectCode,
    examTitle: raw.examTitle,
    submittedAt: raw.submittedAt,
    createdAt: raw.createdAt
  };
}
