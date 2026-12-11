// Usage: npm run verify-invariants
// Exits with code 1 if the ledger and wallets disagree.
import { connectDb, disconnectDb } from '../src/config/db.js';
import { verifyLedgerIntegrity } from '../src/modules/ledger/ledger.integrity.js';

try {
  await connectDb();
  const report = await verifyLedgerIntegrity();
  console.log(JSON.stringify(report, null, 2));
  if (!report.ok) process.exitCode = 1;
} catch (err) {
  console.error(err);
  process.exitCode = 1;
} finally {
  await disconnectDb();
}
