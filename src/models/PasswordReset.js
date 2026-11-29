import mongoose from 'mongoose';

const passwordResetSchema = new mongoose.Schema(
  {
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true
    },
    email: {
      type: String,
      required: true,
      lowercase: true,
      trim: true
    },
    requestTokenHash: {
      type: String,
      required: true,
      unique: true,
      index: true
    },
    otpHash: {
      type: String,
      default: null
    },
    otpExpiresAt: {
      type: Date,
      required: true
    },
    expiresAt: {
      type: Date,
      required: true
    },
    attempts: {
      type: Number,
      default: 0
    },
    resendAvailableAt: {
      type: Date,
      default: null
    },
    verifiedAt: {
      type: Date,
      default: null
    },
    resetTokenHash: {
      type: String,
      default: null
    },
    consumedAt: {
      type: Date,
      default: null
    },
    requestIp: {
      type: String,
      default: null
    }
  },
  { timestamps: true }
);

passwordResetSchema.index({ userId: 1, consumedAt: 1 });
passwordResetSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 86400 });

export default mongoose.model('PasswordReset', passwordResetSchema);
