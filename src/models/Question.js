import mongoose from 'mongoose';

const questionSchema = new mongoose.Schema(
  {
    quiz: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Quiz',
      required: true,
      index: true
    },
    text: {
      type: String,
      required: [true, 'Question text is required'],
      trim: true,
      maxlength: [2000, 'Question text cannot exceed 2000 characters']
    },
    options: {
      type: [
        {
          text: {
            type: String,
            required: [true, 'Option text is required'],
            trim: true,
            maxlength: [500, 'Option cannot exceed 500 characters']
          }
        }
      ],
      validate: {
        validator(options) {
          return Array.isArray(options) && options.length >= 2 && options.length <= 6;
        },
        message: 'A question must have between 2 and 6 options'
      }
    },
    correctOptionIndex: {
      type: Number,
      required: [true, 'Correct option is required'],
      min: 0
    },
    explanation: {
      type: String,
      trim: true,
      maxlength: [2000, 'Explanation cannot exceed 2000 characters']
    },
    order: {
      type: Number,
      default: 0
    }
  },
  { timestamps: true }
);

questionSchema.pre('validate', function validateCorrectOption(next) {
  if (
    typeof this.correctOptionIndex === 'number' &&
    Array.isArray(this.options) &&
    this.correctOptionIndex >= this.options.length
  ) {
    this.invalidate('correctOptionIndex', 'Correct option index is out of range');
  }
  return next();
});

questionSchema.index({ quiz: 1, order: 1 });

export default mongoose.model('Question', questionSchema);
