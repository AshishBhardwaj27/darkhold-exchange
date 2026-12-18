// Makes the database's indexes match the models exactly: creates missing ones and DROPS ones the models no longer define.
//   node scripts/sync-indexes.js
// Careful on a real production database: it would also drop any index someone created by hand.
import mongoose from 'mongoose';
import { connectDb, disconnectDb, initModels } from '../src/config/db.js';
import '../src/app.js'; // loads every route, service and model, so every model is registered

try {
  await connectDb();
  await initModels();
  const names = mongoose.modelNames();
  if (names.length === 0) throw new Error('No models are registered, so there is nothing to sync.');
  for (const name of names) {
    const dropped = await mongoose.model(name).syncIndexes();
    console.log(`${name}: ${dropped.length > 0 ? `dropped ${dropped.join(', ')}` : 'indexes already match'}`);
  }
  console.log(`\nChecked ${names.length} models in "${mongoose.connection.name}".`);
} catch (error) {
  console.error(error);
  process.exitCode = 1;
} finally {
  await disconnectDb();
}