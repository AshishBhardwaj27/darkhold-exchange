// Prepares the benchmark database and writes benchmarks/fixtures.json (tokens and ids for the load tests).
//   Unix:       set -a; source benchmarks/bench.env; set +a; npm run bench:setup -- --traders=100 --instruments=4
//   PowerShell: run via benchmarks/scenario.ps1 (or load benchmarks/bench.env before npm run bench:setup)
import { parseArgs } from 'node:util';
import { writeFileSync } from 'node:fs';
import jwt from 'jsonwebtoken';
import mongoose from 'mongoose';
import { env } from '../src/config/env.js';
import { connectDb, disconnectDb, initModels } from '../src/config/db.js';
import { Category } from '../src/modules/assets/category.model.js';
import { Instrument } from '../src/modules/assets/instrument.model.js';
import { User } from '../src/modules/users/user.model.js';
import { computePricing } from '../src/modules/assets/pricing.js';
import { grantUnitsInSession } from '../src/modules/assets/units.service.js';
import { createWallet } from '../src/modules/wallet/wallet.service.js';
import { postTransfers } from '../src/modules/ledger/ledger.service.js';
import { verifyLedgerIntegrity } from '../src/modules/ledger/ledger.integrity.js';
import { ACCOUNT } from '../src/modules/ledger/accounts.js';
import { TX_TYPE } from '../src/modules/ledger/ledger.constants.js';
import { runInTransaction } from '../src/utils/transaction.js';
import { assertSafeBenchmarkUri, assertSafeBenchmarkConnection } from './lib/dbSafety.js';

const { values } = parseArgs({
  options: {
    traders: { type: 'string', default: '100' },
    instruments: { type: 'string', default: '4' },
    units: { type: 'string', default: '200' }, // tickets per trader per market
    fundsRupees: { type: 'string', default: '10000000' }, // wallet balance per trader
    seed: { type: 'string', default: '1' },
  },
});
const traderCount = Number(values.traders);
const instrumentCount = Number(values.instruments);
const unitsPerTrader = Number(values.units);
const fundsPaise = Number(values.fundsRupees) * 100;
const FACE_VALUES = [200_000, 100_000, 350_000, 150_000]; // ₹2,000, ₹1,000, ₹3,500, ₹1,500

async function pool(items, size, work) {
  let next = 0;
  await Promise.all(
    Array.from({ length: size }, async () => {
      while (next < items.length) {
        const item = items[next];
        next += 1;
        await work(item);
      }
    })
  );
}

let connected = false;
try {
  assertSafeBenchmarkUri(env.MONGODB_URI);

  await connectDb();
  connected = true;
  await initModels();

  assertSafeBenchmarkConnection(mongoose.connection.name, env.MONGODB_URI);

  console.log(`Preparing "${mongoose.connection.name}" (wiping it first)...`);
  for (const collection of await mongoose.connection.db.collections()) await collection.deleteMany({});
  for (const name of mongoose.modelNames()) await mongoose.model(name).syncIndexes(); // exactly the indexes the models define

  const category = await Category.create({ slug: 'bench', name: 'Benchmark', maxResaleBps: 12_000 });
  const instruments = [];
  for (let i = 0; i < instrumentCount; i += 1) {
    instruments.push(
      await Instrument.create({
        code: `BENCH-${i + 1}`,
        name: `Benchmark Market ${i + 1}`,
        categoryId: category._id,
        faceValuePaise: FACE_VALUES[i % FACE_VALUES.length],
      })
    );
  }

  const traders = Array.from({ length: traderCount }, (_, i) => ({
    _id: new mongoose.Types.ObjectId(),
    email: `bench${i + 1}@bench.local`,
    username: `bench_${i + 1}`,
    passwordHash: 'not-a-real-hash', // load tests use tokens, never logins (password hashing would dominate the results)
    fullName: `Bench Trader ${i + 1}`,
  }));
  await User.insertMany(traders);

  console.log(`Funding ${traderCount} wallets through the ledger...`);
  await pool(traders, 8, (trader) =>
    runInTransaction(async (session) => {
      await createWallet(trader._id, session);
      await postTransfers(
        {
          type: TX_TYPE.DEPOSIT,
          uniqueRef: `bench-fund:${trader._id}`,
          transfers: [{ from: ACCOUNT.EXTERNAL_BANK, to: ACCOUNT.userAvailable(String(trader._id)), amountPaise: fundsPaise }],
        },
        session
      );
    })
  );

  console.log(`Granting ${unitsPerTrader} tickets per trader in each of ${instrumentCount} markets...`);
  await Promise.all(
    instruments.map(async (instrument) => {
      for (const trader of traders) {
        await runInTransaction((session) =>
          grantUnitsInSession({ instrumentId: instrument._id, userId: trader._id, quantity: unitsPerTrader }, session)
        );
      }
    })
  );

  const report = await verifyLedgerIntegrity();
  if (!report.ok) throw new Error(`The ledger is inconsistent after setup: ${report.problems[0]}`);

  const fixtures = {
    createdAt: new Date().toISOString(),
    config: { traders: traderCount, instruments: instrumentCount, unitsPerTrader, fundsPaise, seed: Number(values.seed) },
    traders: traders.map((trader) => ({
      id: String(trader._id),
      token: jwt.sign({ tv: 0 }, env.JWT_SECRET, { algorithm: 'HS256', subject: String(trader._id), expiresIn: '12h' }),
    })),
    instruments: instruments.map((instrument) => {
      const pricing = computePricing({ instrument, category });
      return {
        id: String(instrument._id),
        code: instrument.code,
        faceValuePaise: instrument.faceValuePaise,
        tickSizePaise: pricing.tickSizePaise,
        minPricePaise: pricing.minPricePaise,
        maxResalePricePaise: pricing.maxResalePricePaise,
      };
    }),
  };
  writeFileSync(new URL('./fixtures.json', import.meta.url), `${JSON.stringify(fixtures, null, 2)}\n`);
  console.log(`Done. ${traderCount} traders, ${instrumentCount} markets. Wrote benchmarks/fixtures.json`);
} catch (error) {
  console.error(error);
  process.exitCode = 1;
} finally {
  if (connected) await disconnectDb();
}
