import mongoose from 'mongoose';

const examInformationSchema = new mongoose.Schema(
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
      index: true
    },
    fullName: {
      type: String,
      required: [true, 'Full name is required'],
      trim: true,
      maxlength: [100, 'Full name cannot exceed 100 characters']
    },
    rollNumber: {
      type: String,
      required: [true, 'Roll number is required'],
      trim: true,
      maxlength: [40, 'Roll number cannot exceed 40 characters']
    },
    department: {
      type: String,
      required: [true, 'Department is required'],
      trim: true,
      maxlength: [120, 'Department cannot exceed 120 characters']
    },
    subjectName: {
      type: String,
      required: [true, 'Subject name is required'],
      trim: true,
      maxlength: [120, 'Subject name cannot exceed 120 characters']
    },
    subjectCode: {
      type: String,
      required: [true, 'Subject code is required'],
      trim: true,
      uppercase: true,
      maxlength: [20, 'Subject code cannot exceed 20 characters'],
      match: [/^[A-Za-z]{2,12}-\d{2,4}$/, 'Subject code must look like DBMS-301']
    },
    examTitle: {
      type: String,
      required: [true, 'Exam title is required'],
      trim: true,
      maxlength: [150, 'Exam title cannot exceed 150 characters']
    },
    submittedAt: {
      type: Date,
      default: Date.now
    },
    ipAddress: String,
    userAgent: String
  },
  { timestamps: true }
);

examInformationSchema.index({ student: 1, quiz: 1, createdAt: -1 });
examInformationSchema.index({ quiz: 1, submittedAt: -1 });

export default mongoose.model('ExamInformation', examInformationSchema);
