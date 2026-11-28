import mongoose from 'mongoose';

const quizSchema = new mongoose.Schema(
  {
    title: {
      type: String,
      required: [true, 'Quiz title is required'],
      trim: true,
      maxlength: [150, 'Title cannot exceed 150 characters']
    },
    description: {
      type: String,
      trim: true,
      maxlength: [2000, 'Description cannot exceed 2000 characters']
    },
    subject: {
      type: String,
      required: [true, 'Subject is required'],
      trim: true,
      maxlength: [100, 'Subject cannot exceed 100 characters']
    },
    subjectName: {
      type: String,
      required: [true, 'Subject name is required'],
      trim: true,
      maxlength: [120, 'Subject name cannot exceed 120 characters']
    },
    subjectCode: {
      type: String,
      trim: true,
      uppercase: true,
      maxlength: [20, 'Subject code cannot exceed 20 characters'],
      match: [/^[A-Za-z]{2,12}-\d{2,4}$/, 'Subject code must look like DBMS-301']
    },
    university: {
      type: String,
      required: [true, 'University is required'],
      trim: true,
      maxlength: 120
    },
    department: {
      type: String,
      required: [true, 'Department is required'],
      trim: true,
      maxlength: 120
    },
    class: {
      type: String,
      required: [true, 'Academic year / class is required'],
      trim: true,
      maxlength: 120
    },
    semester: {
      type: String,
      required: [true, 'Semester is required'],
      trim: true,
      maxlength: [40, 'Semester cannot exceed 40 characters']
    },
    section: {
      type: String,
      required: [true, 'Section is required'],
      trim: true,
      maxlength: 40
    },
    createdBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true
    },
    durationMinutes: {
      type: Number,
      required: [true, 'Duration is required'],
      min: [1, 'Duration must be at least 1 minute'],
      max: [600, 'Duration cannot exceed 600 minutes']
    },
    totalMarks: {
      type: Number,
      required: [true, 'Total marks is required'],
      min: [1, 'Total marks must be at least 1']
    },
    passingMarks: {
      type: Number,
      required: [true, 'Passing marks is required'],
      min: [0, 'Passing marks cannot be negative']
    },
    negativeMarking: {
      type: Boolean,
      default: false
    },
    negativeMarkValue: {
      type: Number,
      default: 0,
      min: [0, 'Negative mark value cannot be negative']
    },
    startTime: {
      type: Date,
      required: [true, 'Start time is required']
    },
    endTime: {
      type: Date,
      required: [true, 'End time is required']
    },
    shuffleQuestions: {
      type: Boolean,
      default: true
    },
    shuffleOptions: {
      type: Boolean,
      default: true
    },
    maxViolations: {
      type: Number,
      default: 3,
      min: [0, 'Max violations cannot be negative'],
      max: [20, 'Max violations cannot exceed 20']
    },
    attemptsAllowed: {
      type: Number,
      default: 1,
      min: [1, 'At least one attempt must be allowed'],
      max: [10, 'Attempts allowed cannot exceed 10']
    },
    maxParticipants: {
      type: Number,
      default: 50,
      min: [1, 'At least one participant is required']
    },
    participantsCount: {
      type: Number,
      default: 0,
      min: [0, 'Participant count cannot be negative']
    },
    showCorrectAnswers: {
      type: Boolean,
      default: false
    },
    isPublished: {
      type: Boolean,
      default: false
    },
    instructions: {
      type: String,
      trim: true,
      maxlength: [2000, 'Instructions cannot exceed 2000 characters']
    },
    pdfUrl: {
      type: String,
      trim: true
    },
    pdfFileName: {
      type: String,
      trim: true
    },
    pdfOriginalName: {
      type: String,
      trim: true,
      maxlength: [255, 'File name cannot exceed 255 characters']
    },
    pdfUploadedAt: Date,
    studentListPdfUrl: {
      type: String,
      trim: true
    },
    studentListPdfFileName: {
      type: String,
      trim: true
    },
    studentListPdfOriginalName: {
      type: String,
      trim: true,
      maxlength: [255, 'File name cannot exceed 255 characters']
    },
    studentListPdfUploadedAt: Date,
    studentListExtracted: {
      type: Boolean,
      default: false
    },
    studentListExtractionStatus: {
      type: String,
      enum: ['none', 'processing', 'ready', 'failed', 'confirmed'],
      default: 'none',
      index: true
    },
    authorizedStudentsCount: {
      type: Number,
      default: 0,
      min: [0, 'Authorized students count cannot be negative']
    },
    questionsCount: {
      type: Number,
      default: 0
    },
    extractionStatus: {
      type: String,
      enum: ['none', 'processing', 'ready', 'failed', 'validated'],
      default: 'none',
      index: true
    },
    extractionValidated: {
      type: Boolean,
      default: false
    },
  latestExtraction: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'QuestionExtraction'
  },
  rollNumberStart: {
    type: String,
    trim: true,
    maxlength: 40
  },
  rollNumberEnd: {
    type: String,
    trim: true,
    maxlength: 40
  },
  rollNumberPrefix: {
    type: String,
    trim: true,
    uppercase: true,
    maxlength: 120
  },
  rollNumberStartSuffix: {
    type: Number,
    min: 0
  },
  rollNumberEndSuffix: {
    type: Number,
    min: 0
  }
  },
  { timestamps: true }
);

quizSchema.index({ isPublished: 1, startTime: 1, endTime: 1 });
quizSchema.index({ rollNumberPrefix: 1, rollNumberStartSuffix: 1, rollNumberEndSuffix: 1 });

quizSchema.pre('validate', function validateQuiz(next) {
  if (!this.subject && this.subjectName) {
    this.subject = this.subjectName;
  }
  if (!this.subjectName && this.subject) {
    this.subjectName = this.subject;
  }
  if (this.subjectCode) {
    this.subjectCode = this.subjectCode.toUpperCase();
  }
  if (this.startTime && this.endTime && this.endTime <= this.startTime) {
    this.invalidate('endTime', 'End time must be after start time');
  }
  if (typeof this.passingMarks === 'number' && typeof this.totalMarks === 'number' && this.passingMarks > this.totalMarks) {
    this.invalidate('passingMarks', 'Passing marks cannot exceed total marks');
  }
  if (this.negativeMarking && typeof this.negativeMarkValue === 'number' && this.negativeMarkValue <= 0) {
    this.invalidate('negativeMarkValue', 'Negative mark value must be greater than 0 when negative marking is enabled');
  }
  return next();
});

export default mongoose.model('Quiz', quizSchema);

