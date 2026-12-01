import mongoose from 'mongoose';

// Opens the MongoDB connection once, at startup. The connection string comes from
// MONGODB_URI in the environment (.env locally, project settings on Vercel), never from source.
export async function connectDB() {
    const uri = process.env.MONGODB_URI;
    if (!uri) {
        throw new Error('MONGODB_URI is not set. Add your MongoDB connection string to .env.');
    }
    await mongoose.connect(uri);
    console.log(`Connected to MongoDB database "${mongoose.connection.name}"`);
}
