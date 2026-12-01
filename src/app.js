import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import morgan from 'morgan';
import authRoutes from './routes/authRoutes.js';
import userRoutes from './routes/userRoutes.js';
import quizRoutes from './routes/quizRoutes.js';
import questionRoutes from './routes/questionRoutes.js';
import attemptRoutes from './routes/attemptRoutes.js';
import resultRoutes from './routes/resultRoutes.js';
import adminRoutes from './routes/adminRoutes.js';
import registeredStudentRoutes from './routes/registeredStudentRoutes.js';
import v2Routes from './routes/v2Routes.js';
import { uploadsDir } from './middleware/upload.js';
import { errorHandler, notFound } from './middleware/errorHandler.js';

const app = express();

const allowedOrigins = (process.env.CLIENT_URLS || 'http://localhost:5173')
  .split(',')
  .map((origin) => origin.trim())
  .filter(Boolean);

app.set('trust proxy', 1);
app.use(
  helmet({
    crossOriginResourcePolicy: { policy: 'cross-origin' }
  })
);
app.use(
  cors({
    origin(origin, callback) {
      if (!origin) return callback(null, true);
      const isLocalhost = /^https?:\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin);
      if (allowedOrigins.includes(origin) || (process.env.NODE_ENV !== 'production' && isLocalhost)) {
        return callback(null, true, { credentials: true });
      }
      const error = new Error('This origin is not allowed by CORS');
      error.statusCode = 403;
      return callback(error);
    }
  })
);
app.use(express.json({ limit: '1mb' }));
app.use(express.urlencoded({ extended: true }));
if (process.env.NODE_ENV !== 'test') {
  app.use(morgan(process.env.NODE_ENV === 'production' ? 'combined' : 'dev'));
}

app.get('/api/health', (_req, res) => {
  res.json({
    success: true,
    message: 'Smart Quiz API is running',
    timestamp: new Date().toISOString()
  });
});

app.use('/uploads', express.static(uploadsDir, { maxAge: '1d' }));

app.use('/api/auth', authRoutes);
app.use('/api/users', userRoutes);
app.use('/api/quizzes', quizRoutes);
app.use('/api/questions', questionRoutes);
app.use('/api/attempts', attemptRoutes);
app.use('/api/results', resultRoutes);
app.use('/api/teacher', adminRoutes);
app.use('/api/admin', adminRoutes);
app.use('/api/teacher/registered-students', registeredStudentRoutes);

app.use('/api/v2/quizzes', quizRoutes);
app.use('/api/v2/results', resultRoutes);
app.use('/api/v2', v2Routes);

app.use(notFound);
app.use(errorHandler);

export default app;
