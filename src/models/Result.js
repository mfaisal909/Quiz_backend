import mongoose from 'mongoose';

const breakdownSchema = new mongoose.Schema(
  {
    question: { type: mongoose.Schema.Types.ObjectId, ref: 'Question' },
    questionText: String,
    options: [String],
    correctOptionIndex: Number,
    selectedOptionIndex: { type: Number, default: null },
    isCorrect: { type: Boolean, default: false },
    marksAwarded: { type: Number, default: 0 },
    explanation: String
  },
  { _id: false }
);

const resultSchema = new mongoose.Schema(
  {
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
    attempt: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'QuizAttempt',
      required: true,
      unique: true
    },
    examInformation: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'ExamInformation',
      index: true
    },
    studentName: { type: String, trim: true },
    rollNumber: { type: String, trim: true, index: true },
    department: { type: String, trim: true },
    subjectName: { type: String, trim: true },
    subjectCode: { type: String, trim: true, uppercase: true, index: true },
    examTitle: { type: String, trim: true },
    score: { type: Number, required: true },
    totalMarks: { type: Number, required: true },
    percentage: { type: Number, required: true },
    passed: { type: Boolean, required: true },
    correctCount: { type: Number, default: 0 },
    wrongCount: { type: Number, default: 0 },
    unansweredCount: { type: Number, default: 0 },
    violationCount: { type: Number, default: 0 },
    submittedAt: { type: Date, default: Date.now },
    timeTakenSeconds: { type: Number, default: 0 },
    showCorrectAnswers: { type: Boolean, default: false },
    breakdown: [breakdownSchema]
  },
  { timestamps: true }
);

resultSchema.index({ student: 1, submittedAt: -1 });
resultSchema.index({ quiz: 1, submittedAt: -1 });

export default mongoose.model('Result', resultSchema);
