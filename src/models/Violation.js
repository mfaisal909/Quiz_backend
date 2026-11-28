import mongoose from 'mongoose';

const violationSchema = new mongoose.Schema(
  {
    attempt: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'QuizAttempt',
      required: true,
      index: true
    },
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
    type: {
      type: String,
      enum: [
        'tab-switch',
        'window-blur',
        'fullscreen-exit',
        'fullscreen-request-denied',
        'copy-attempt',
        'paste-attempt',
        'other'
      ],
      default: 'other'
    },
    details: { type: String, maxlength: 500 },
    userAgent: String,
    ipAddress: String,
    timestamp: { type: Date, default: Date.now }
  },
  { timestamps: true }
);

violationSchema.index({ attempt: 1, timestamp: 1 });
violationSchema.index({ quiz: 1, timestamp: -1 });

export default mongoose.model('Violation', violationSchema);
