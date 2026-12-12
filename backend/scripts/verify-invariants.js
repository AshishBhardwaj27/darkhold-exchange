// Usage: npm run verify-invariants   (run when no orders are in flight)
// Exits with code 1 if anything disagrees: ledger, wallets, orders, books, tickets, trades.
import { connectDb, disconnectDb, initModels } from '../src/config/db.js';
import { verifyExchangeInvariants } from '../src/modules/orders/orders.invariants.js';

try {
  await connectDb();
  await initModels();
  const report = await verifyExchangeInvariants();
  console.log(JSON.stringify(report, null, 2));
  if (!report.ok) process.exitCode = 1;
} catch (err) {
  console.error(err);
  process.exitCode = 1;
} finally {
  await disconnectDb();
}