import { Router } from 'express';
import {
  listRegisteredStudents,
  createRegisteredStudent,
  bulkCreateRegisteredStudents,
  bulkCreateRegisteredStudentsPdf,
  confirmRegisteredStudentsPdf,
  updateRegisteredStudent,
  deleteRegisteredStudent,
  verifyRollNumber
} from '../controllers/registeredStudentController.js';
import { authenticate, authorizeTeacher } from '../middleware/auth.js';
import { uploadRegisteredStudentsCsv, uploadRegisteredStudentsPdf } from '../middleware/upload.js';
import { validate } from '../middleware/validate.js';
import { body } from 'express-validator';

const router = Router();

router.use(authenticate, authorizeTeacher);

const createValidators = [
  body('name').optional({ values: 'falsy' }).trim().isLength({ max: 100 }),
  body('rollNumber').trim().notEmpty().withMessage('Roll number is required').isLength({ max: 40 }),
  body('university').optional({ values: 'falsy' }).trim().isLength({ max: 120 }),
  body('department').optional({ values: 'falsy' }).trim().isLength({ max: 120 }),
  body('class').optional({ values: 'falsy' }).trim().isLength({ max: 120 }),
  body('semester').optional({ values: 'falsy' }).trim().isLength({ max: 40 }),
  body('section').optional({ values: 'falsy' }).trim().isLength({ max: 40 }),
  body('subjectName').optional({ values: 'falsy' }).trim().isLength({ max: 120 }),
  body('subjectCode')
    .optional({ values: 'falsy' })
    .trim()
    .matches(/^[A-Za-z]{2,12}-\d{2,4}$/)
    .withMessage('Subject code must look like DBMS-301')
];

router.get('/', listRegisteredStudents);
router.post('/', createValidators, validate, createRegisteredStudent);
router.post('/bulk', uploadRegisteredStudentsCsv, bulkCreateRegisteredStudents);
router.post('/bulk-pdf', uploadRegisteredStudentsPdf, bulkCreateRegisteredStudentsPdf);
router.post('/confirm-pdf', confirmRegisteredStudentsPdf);
router.put('/:id', createValidators, validate, updateRegisteredStudent);
router.delete('/:id', deleteRegisteredStudent);
router.get('/verify', verifyRollNumber);

export default router;
