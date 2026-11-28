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
    if (error.code === 'ENOTFOUND' || error.message?.includes('querySrv')) {
      throw new Error(
        'MongoDB SRV lookup failed. Your DNS server is refusing SRV queries. '
        + 'Use a standard mongodb:// URI with explicit host:port values, or configure a DNS server that supports SRV records.'
      );
    }
    if (error.name === 'MongooseServerSelectionError') {
      throw new Error(
        'Cannot select a MongoDB server. Check the credentials in MONGODB_URI and, for Atlas, add your current public IP to Network Access.'
      );
    }
    throw new Error('MongoDB connection failed: ' + error.message);
  }
}

export async function disconnectDB() {
  await mongoose.disconnect();
}
