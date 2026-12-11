// Usage:
//   npm run seed
//   npm run seed -- --password 'MyDemoPass1'
// Safe to run repeatedly: it only adds what is missing.
import { parseArgs } from 'node:util';
import { env } from '../src/config/env.js';
import { connectDb, disconnectDb, initModels } from '../src/config/db.js';
import { runSeed, DEFAULT_DEMO_PASSWORD } from '../src/seed/seed.service.js';

if (env.NODE_ENV === 'production') {
  console.error('Refusing to seed demo data in production.');
  process.exit(1);
}

const { values } = parseArgs({ options: { password: { type: 'string' } } });
const demoPassword = values.password ?? DEFAULT_DEMO_PASSWORD;

try {
  await connectDb();
  await initModels();
  const summary = await runSeed({ demoPassword });

  console.log('\nSeed finished (numbers = newly created this run):');
  console.table(summary);
  console.log('Demo logins (only valid for users created on the FIRST run):');
  console.log('  demo.trader1@darkhold.local ... demo.trader4@darkhold.local');
  console.log(`  password: ${demoPassword}`);
  console.log('All seed records are flagged isSeed=true. Admin: use "npm run create-admin".\n');
} catch (err) {
  console.error(err);
  process.exitCode = 1;
} finally {
  await disconnectDb();
}