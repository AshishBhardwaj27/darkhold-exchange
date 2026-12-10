import mongoose from 'mongoose';
import { connectDb, disconnectDb } from '../../src/config/db.js';

export async function connectTestDb() {
  await connectDb();
  // Build the unique indexes before any test relies on them.
  await Promise.all(Object.values(mongoose.models).map((model) => model.init()));
}

export async function clearDb() {
  // Safety net: never wipe a database that is not clearly a test database.
  if (!mongoose.connection.name.includes('test')) {
    throw new Error(
      `Refusing to wipe database "${mongoose.connection.name}": its name must contain "test"`
    );
  }
  const collections = await mongoose.connection.db.collections();
  await Promise.all(collections.map((collection) => collection.deleteMany({})));
}

export const disconnectTestDb = disconnectDb;