import mongoose from 'mongoose';

const passwordResetSchema = new mongoose.Schema(
  {
    email: {
      type: String,
      required: true,
      unique: true,
      lowercase: true,
      trim: true
    },
    otpHash: {
      type: String,
      select: false
    },
    otpExpiresAt: Date,
    attempts: {
      type: Number,
      default: 0
    },
    lastSentAt: Date,
    resetTokenHash: {
      type: String,
      select: false
    },
    resetTokenExpiresAt: Date,
    verifiedAt: Date,
    expiresAt: {
      type: Date,
      required: true
    }
  },
  { timestamps: true }
);

passwordResetSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });
passwordResetSchema.index({ resetTokenHash: 1 }, { sparse: true, unique: true });

export default mongoose.model('PasswordReset', passwordResetSchema);