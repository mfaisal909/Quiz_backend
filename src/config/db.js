import mongoose from 'mongoose';

export async function connectDB() {
  const uri = process.env.MONGODB_URI;

  if (!uri) {
    throw new Error('MONGODB_URI is not defined. Copy .env.example to .env and configure it.');
  }

  mongoose.set('strictQuery', true);

  try {
    const conn = await mongoose.connect(uri);
    console.log(`MongoDB connected: ${conn.connection.host}/${conn.connection.name}`);
    return conn;
  } catch (error) {
    const isDNSError = error.code === 'ECONNREFUSED' || error.code === 'ENOTFOUND' || error.message.includes('querySrv');
    if (isDNSError) {
      throw new Error(
        'MongoDB Atlas DNS resolution failed. Verify the cluster hostname in MONGODB_URI matches your Atlas cluster. '
        + 'Get the correct connection string from MongoDB Atlas (Connect -> Connect your application).'
      );
    }
    throw new Error('MongoDB connection failed: ' + error.message);
  }
}

export async function disconnectDB() {
  await mongoose.disconnect();
}
