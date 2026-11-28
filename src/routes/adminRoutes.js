import { Router } from 'express';
import { getDashboard, getTopStudents } from '../controllers/adminController.js';
import { authenticate, authorizeTeacher } from '../middleware/auth.js';

const router = Router();

router.use(authenticate, authorizeTeacher);
router.get('/dashboard', getDashboard);
router.get('/dashboard/top-students', getTopStudents);

export default router;
