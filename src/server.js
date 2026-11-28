import 'dotenv/config';
import app from './app.js';
import { connectDB } from './config/db.js';

const PORT = Number(process.env.PORT) || 5000;

async function start() {
  if (!process.env.JWT_SECRET) {
    console.error('JWT_SECRET is missing. Copy .env.example to .env and set a secret.');
    process.exit(1);
  }

  await connectDB();

  const server = app.listen(PORT, () => {
    console.log(`Smart Quiz API listening on http://localhost:${PORT}`);
  });

  server.keepAliveTimeout = 65000;
  server.headersTimeout = 66000;

  server.on('error', (error) => {
    if (error.code === 'EADDRINUSE') {
      console.error(
        `Port ${PORT} is already in use. Stop the process using it, or set a different PORT in backend/.env.`
      );
    } else {
      console.error('Server failed to start:', error);
    }
    process.exit(1);
  });

  const shutdown = (signal) => {
    console.log(`\n${signal} received. Closing server...`);
    server.close(() => process.exit(0));
  };

  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('unhandledRejection', (error) => {
    console.error('Unhandled rejection:', error);
  });
  process.on('uncaughtException', (error) => {
    console.error('Uncaught exception:', error);
  });
}

start().catch((error) => {
  console.error('Failed to start server:', error);
  process.exit(1);
});
