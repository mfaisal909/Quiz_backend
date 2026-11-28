import mongoose from 'mongoose';

const registeredStudentSchema = new mongoose.Schema(
  {
  name: {
    type: String,
    trim: true,
    maxlength: [100, 'Name cannot exceed 100 characters']
  },
    rollNumber: {
      type: String,
      required: [true, 'Roll number is required'],
      trim: true,
      maxlength: [40, 'Roll number cannot exceed 40 characters'],
      index: true
    },
    university: {
      type: String,
      trim: true,
      maxlength: [120, 'University cannot exceed 120 characters']
    },
  department: {
    type: String,
    trim: true,
    maxlength: [120, 'Department cannot exceed 120 characters']
  },
  class: {
    type: String,
    trim: true,
    maxlength: [120, 'Class cannot exceed 120 characters']
  },
  semester: {
    type: String,
    trim: true,
    maxlength: [40, 'Semester cannot exceed 40 characters']
  },
  section: {
    type: String,
    trim: true,
    maxlength: [40, 'Section cannot exceed 40 characters']
  },
  subjectName: {
    type: String,
    trim: true,
    maxlength: [120, 'Subject name cannot exceed 120 characters']
  },
  subjectCode: {
    type: String,
    trim: true,
    uppercase: true,
    maxlength: [20, 'Subject code cannot exceed 20 characters'],
    match: [/^[A-Za-z]{2,12}-\d{2,4}$/, 'Subject code must look like DBMS-301'],
    index: true
  },
    createdBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true
    },
    quiz: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Quiz',
      index: true
    },
    isActive: {
      type: Boolean,
      default: true
    }
  },
  { timestamps: true }
);

// Prevent duplicate roll numbers within the same class (same teacher, class, semester, section, subject)
registeredStudentSchema.index(
  { rollNumber: 1, class: 1, semester: 1, section: 1, subjectCode: 1, createdBy: 1 },
  { unique: true, partialFilterExpression: { quiz: { $exists: false }, class: { $exists: true } } }
);

// Prevent duplicate teacher-level roll number authorizations
registeredStudentSchema.index(
  { rollNumber: 1, createdBy: 1 },
  { unique: true, partialFilterExpression: { quiz: { $exists: false }, class: { $exists: false } } }
);

// Prevent duplicate roll numbers for the same quiz
registeredStudentSchema.index(
  { rollNumber: 1, quiz: 1, createdBy: 1 },
  { unique: true, partialFilterExpression: { quiz: { $exists: true } } }
);

export default mongoose.model('RegisteredStudent', registeredStudentSchema);
