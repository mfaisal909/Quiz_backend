import mongoose from 'mongoose';

const attemptQuestionSchema = new mongoose.Schema(
  {
    question: { type: mongoose.Schema.Types.ObjectId, ref: 'Question', required: true },
    text: { type: String, required: true },
    options: [{ type: String, required: true }],
    correctOptionIndex: { type: Number, required: true },
    explanation: String,
    optionOrder: [{ type: Number, required: true }]
  },
  { _id: false }
);

const answerSchema = new mongoose.Schema(
  {
    question: { type: mongoose.Schema.Types.ObjectId, required: true },
    selectedOptionIndex: { type: Number, default: null },
    answeredAt: { type: Date, default: Date.now }
  },
  { _id: false }
);

const quizAttemptSchema = new mongoose.Schema(
  {
    examInformation: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'ExamInformation',
      index: true
    },
    studentName: { type: String, trim: true },
    rollNumber: { type: String, trim: true },
    university: { type: String, trim: true },
    department: { type: String, trim: true },
    class: { type: String, trim: true },
    semester: { type: String, trim: true },
    section: { type: String, trim: true },
    subjectName: { type: String, trim: true },
    subjectCode: { type: String, trim: true, uppercase: true },
    examTitle: { type: String, trim: true },
    student: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true
    },
    quiz: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Quiz',
      required: true,
      index: true
    },
    status: {
      type: String,
      enum: ['in-progress', 'submitted', 'auto-submitted', 'reset'],
      default: 'in-progress',
      index: true
    },
    startedAt: { type: Date, default: Date.now },
    endsAt: { type: Date, required: true },
    submittedAt: Date,
    questionSet: [attemptQuestionSchema],
    answers: [answerSchema],
    currentQuestionIndex: { type: Number, default: 0, min: 0 },
    violationsCount: { type: Number, default: 0, min: 0 },
    maxViolations: { type: Number, default: 3 },
    totalMarks: { type: Number, required: true },
    passingMarks: { type: Number, required: true },
    negativeMarkValue: { type: Number, default: 0 },
    showCorrectAnswers: { type: Boolean, default: false },
    quizSnapshot: {
      title: String,
      subject: String,
      subjectName: String,
      subjectCode: String,
      description: String,
      durationMinutes: Number,
      instructions: String
    },
    lastSavedAt: Date,
    resultId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Result'
    },
    attemptNumber: {
      type: Number,
      default: 1,
      min: 1
    },
    resetCount: {
      type: Number,
      default: 0,
      min: 0
    },
    resetAt: Date,
    resetBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User'
    },
    ipAddress: String,
    userAgent: String
  },
  { timestamps: true }
);

// Only one in-progress attempt per student per quiz at a time
quizAttemptSchema.index(
  { student: 1, quiz: 1 },
  { name: 'unique_in_progress_attempt', unique: true, partialFilterExpression: { status: 'in-progress' } }
);

// Prevent duplicate submitted attempts for the same student and quiz
quizAttemptSchema.index(
  { student: 1, quiz: 1 },
  { name: 'unique_completed_attempt', unique: true, partialFilterExpression: { status: { $in: ['submitted', 'auto-submitted'] } } }
);
quizAttemptSchema.index(
  { quiz: 1, rollNumber: 1 },
  { unique: true, partialFilterExpression: { rollNumber: { $type: 'string' }, status: { $ne: 'reset' } } }
);
quizAttemptSchema.index({ student: 1, createdAt: -1 });
quizAttemptSchema.index({ quiz: 1, status: 1 });
quizAttemptSchema.index({ student: 1, quiz: 1, attemptNumber: 1 });

export default mongoose.model('QuizAttempt', quizAttemptSchema);
