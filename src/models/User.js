import mongoose from 'mongoose';
import bcrypt from 'bcryptjs';

const userSchema = new mongoose.Schema(
  {
    name: {
      type: String,
      required: [true, 'Name is required'],
      trim: true,
      maxlength: [100, 'Name cannot exceed 100 characters']
    },
    email: {
      type: String,
      required: [true, 'Email is required'],
      unique: true,
      lowercase: true,
      trim: true,
      match: [/^\S+@\S+\.\S+$/, 'Please provide a valid email address']
    },
    password: {
      type: String,
      required: [true, 'Password is required'],
      minlength: [6, 'Password must be at least 6 characters'],
      select: false
    },
    role: {
      type: String,
      enum: ['teacher', 'admin', 'student'],
      default: 'student'
    },
    studentId: {
      type: String,
      trim: true,
      sparse: true,
      unique: true
    },
    rollNumber: {
      type: String,
      trim: true,
      maxlength: 40,
      unique: true,
      sparse: true,
      index: true
    },
    university: {
      type: String,
      trim: true,
      maxlength: 120
    },
    department: {
      type: String,
      trim: true,
      maxlength: 120
    },
    teacherName: {
      type: String,
      trim: true,
      maxlength: 120
    },
    class: {
      type: String,
      trim: true,
      maxlength: 120
    },
    semester: {
      type: String,
      trim: true,
      maxlength: 40
    },
    section: {
      type: String,
      trim: true,
      maxlength: 40
    },
    subjectName: {
      type: String,
      trim: true,
      maxlength: 120
    },
    subjectCode: {
      type: String,
      trim: true,
      uppercase: true,
      maxlength: 20,
      match: [/^[A-Za-z]{2,12}-\d{2,4}$/, 'Subject code must look like DBMS-301']
    },
    isActive: {
      type: Boolean,
      default: true
    },
    passwordResetTokenHash: {
      type: String,
      select: false
    },
    passwordResetExpiresAt: {
      type: Date,
      select: false
    },
    passwordResetOtpHash: {
      type: String,
      select: false
    },
    passwordResetOtpExpiresAt: {
      type: Date,
      select: false
    },
    passwordResetOtpAttempts: {
      type: Number,
      default: 0,
      select: false
    },
    passwordResetOtpLastSentAt: {
      type: Date,
      select: false
    },
    lastLoginAt: Date
  },
  { timestamps: true }
);

userSchema.pre('save', async function hashPassword(next) {
  if (!this.isModified('password')) return next();
  this.password = await bcrypt.hash(this.password, 12);
  return next();
});

userSchema.methods.comparePassword = function comparePassword(candidate) {
  return bcrypt.compare(candidate, this.password);
};

userSchema.set('toJSON', {
  transform: (_doc, ret) => {
    delete ret.password;
    delete ret.passwordResetTokenHash;
    delete ret.passwordResetExpiresAt;
    delete ret.passwordResetOtpHash;
    delete ret.passwordResetOtpExpiresAt;
    delete ret.passwordResetOtpAttempts;
    delete ret.passwordResetOtpLastSentAt;
    delete ret.__v;
    return ret;
  }
});

export default mongoose.model('User', userSchema);
