// Does MongoDB use an index for the "tickets held by this order / auction" lookups?
//   set -a; source benchmarks/bench.env; set +a; node benchmarks/explain-locks.js
import mongoose from 'mongoose';
import { connectDb, disconnectDb, initModels } from '../src/config/db.js';
import { AssetUnit } from '../src/modules/assets/assetUnit.model.js';
import { UNIT_STATUS } from '../src/modules/assets/assets.constants.js';

/** Stage names of the plan MongoDB chose (not the rejected candidates). */
function stagesOf(plan, found = new Set()) {
  if (plan && typeof plan === 'object') {
    if (typeof plan.stage === 'string') found.add(plan.stage);
    for (const value of Object.values(plan)) stagesOf(value, found);
  }
  return found;
}

try {
  await connectDb();
  await initModels();
  console.log(`Database "${mongoose.connection.name}" holds ${await AssetUnit.estimatedDocumentCount()} tickets.\n`);

  const id = new mongoose.Types.ObjectId(); // the plan does not depend on the id existing
  const queries = [
    ['tickets held by an auction (buy, expiry, cancel)', { lockedByAuctionId: id, status: UNIT_STATUS.LOCKED_AUCTION }],
    ['tickets held by an order (trade settlement, cancel)', { lockedByOrderId: id, status: UNIT_STATUS.LOCKED_ORDER }],
    ['control: tickets to lock for a sale', { ownerId: id, instrumentId: id, status: UNIT_STATUS.OWNED }],
  ];

  const rows = [];
  for (const [name, filter] of queries) {
    const explain = await AssetUnit.find(filter).limit(5).explain('executionStats');
    const stages = [...stagesOf(explain.queryPlanner.winningPlan)];
    rows.push({
      query: name,
      'plan stages': stages.join(' > '),
      'uses an index': stages.includes('IXSCAN'),
      'scans every ticket': stages.includes('COLLSCAN'),
      'documents examined': explain.executionStats.totalDocsExamined,
      'time ms': explain.executionStats.executionTimeMillis,
    });
  }
  console.table(rows);
} catch (error) {
  console.error(error);
  process.exitCode = 1;
} finally {
  await disconnectDb();
}