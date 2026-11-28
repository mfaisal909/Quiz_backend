import mongoose from 'mongoose';

const extractedQuestionSchema = new mongoose.Schema(
  {
    number: { type: Number },
    text: { type: String, trim: true, default: '' },
    options: [
      {
        text: { type: String, trim: true, default: '' },
        _id: false
      }
    ],
    correctOptionIndex: { type: Number, default: null },
    explanation: { type: String, trim: true, default: '' },
    warnings: [{ type: String }]
  },
  { _id: false }
);

const extractionSchema = new mongoose.Schema(
  {
    quiz: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Quiz',
      required: true,
      index: true
    },
    createdBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true
    },
    status: {
      type: String,
      enum: ['processing', 'ready', 'failed', 'validated'],
      default: 'processing',
      index: true
    },
    source: {
      type: String,
      enum: ['text', 'ocr'],
      default: null
    },
    fileName: { type: String, trim: true },
    filePath: { type: String },
    pages: { type: Number, default: 0 },
    answerKeyFileName: { type: String, trim: true },
    answerKeyFilePath: { type: String },
    answerKeyPages: { type: Number, default: 0 },
    answerKeySource: {
      type: String,
      enum: ['text', 'ocr', 'embedded'],
      default: null
    },
    answerKeyRawText: { type: String, default: '' },
    progress: {
      current: { type: Number, default: 0 },
      total: { type: Number, default: 0 }
    },
    rawText: { type: String, default: '' },
    questions: [extractedQuestionSchema],
    stats: {
      questionCount: { type: Number, default: 0 },
      answeredCount: { type: Number, default: 0 },
      answerKeyFound: { type: Boolean, default: false },
      answerKeySource: { type: String, default: null },
      answerKeyAnswerCount: { type: Number, default: 0 },
      answerKeyMatchedCount: { type: Number, default: 0 },
      warningsCount: { type: Number, default: 0 }
    },
    error: { type: String },
    validatedAt: Date,
    importedQuestionIds: [{ type: mongoose.Schema.Types.ObjectId, ref: 'Question' }]
  },
  { timestamps: true }
);

extractionSchema.index({ quiz: 1, createdAt: -1 });

export default mongoose.model('QuestionExtraction', extractionSchema);
