const mongoose = require('mongoose');

const RETRY_MS = 5000;

/**
 * Connect to MongoDB. On failure (e.g. Atlas blocks the current IP, or there is no network)
 * keep retrying instead of exiting, so the API comes back by itself once the database is reachable.
 * After the first successful connection mongoose reconnects automatically on its own.
 */
const connectDB = async () => {
  try {
    const conn = await mongoose.connect(process.env.MONGO_URI, { serverSelectionTimeoutMS: 10000 });
    console.log(`MongoDB Connected: ${conn.connection.host}`);
  } catch (error) {
    console.error(`Error connecting to MongoDB: ${error.message}`);
    if (/SSL|TLS|whitelist|IP/i.test(error.message)) {
      console.error('  -> Atlas có thể đang chặn IP hiện tại: kiểm tra Atlas > Security > Network Access.');
    }
    console.error(`  -> Thử kết nối lại sau ${RETRY_MS / 1000} giây...`);
    setTimeout(connectDB, RETRY_MS);
  }
};

mongoose.connection.on('disconnected', () => console.warn('MongoDB disconnected, mongoose will try to reconnect...'));
mongoose.connection.on('reconnected', () => console.log('MongoDB reconnected'));

module.exports = connectDB;
