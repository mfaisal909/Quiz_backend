import { Router } from 'express';
import { body } from 'express-validator';
import { deleteQuestion, updateQuestion } from '../controllers/questionController.js';
import { authenticate, authorizeTeacher } from '../middleware/auth.js';
import { validate } from '../middleware/validate.js';

const router = Router();

router.use(authenticate, authorizeTeacher);

const validators = [
  body('text').optional().trim().notEmpty().isLength({ max: 2000 }),
  body('options').optional().custom((options) => {
    if (!Array.isArray(options) || options.length < 2 || options.length > 6) {
      throw new Error('Provide between 2 and 6 options');
    }
    const texts = options.map((option) => (typeof option === 'string' ? option : option?.text));
    if (texts.some((text) => typeof text !== 'string' || !text.trim())) {
      throw new Error('Every option must have text');
    }
    return true;
  }),
  body('correctOptionIndex').optional().isInt({ min: 0 }),
  body('explanation').optional({ values: 'null' }).trim().isLength({ max: 2000 })
];

router.put('/:id', validators, validate, updateQuestion);
router.delete('/:id', deleteQuestion);

export default router;
