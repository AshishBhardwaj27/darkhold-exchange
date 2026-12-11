import bcrypt from 'bcryptjs';
import { env } from '../config/env.js';
import { Category } from '../modules/assets/category.model.js';
import { Instrument } from '../modules/assets/instrument.model.js';
import { INSTRUMENT_STATUS, DEFAULT_TICK_SIZE_PAISE } from '../modules/assets/assets.constants.js';
import { grantUnitsInSession } from '../modules/assets/units.service.js';
import { User } from '../modules/users/user.model.js';
import { createWallet, ensureWallet } from '../modules/wallet/wallet.service.js';
import { postTransfers } from '../modules/ledger/ledger.service.js';
import { ACCOUNT } from '../modules/ledger/accounts.js';
import { TX_TYPE } from '../modules/ledger/ledger.constants.js';
import { runInTransaction } from '../utils/transaction.js';

export const DEFAULT_DEMO_PASSWORD = 'DemoTrader#2027';
const DEMO_FUNDING_PAISE = 10_000_000; // ₹1,00,000 per demo trader

// Everything here is FICTIONAL demo data, and flagged isSeed so the UI can label it.
const CATEGORIES = [
  { slug: 'festival-passes', name: 'Festival Passes', description: 'Multi-day music and arts festival passes.', maxResaleBps: 11000 },
  { slug: 'event-tickets', name: 'Event Tickets', description: 'Single-event tickets: sports, concerts, shows.', maxResaleBps: 12000 },
  { slug: 'collectibles', name: 'Collectibles', description: 'Limited-edition prints and merchandise.', maxResaleBps: 15000 },
];

const INSTRUMENTS = [
  { code: 'NEON-27-GA', name: 'Neon Horizon Festival 2027: General Pass', category: 'festival-passes', faceValuePaise: 350_000, units: 20, description: 'Three-day general admission.' },
  { code: 'NEON-27-VIP', name: 'Neon Horizon Festival 2027: VIP Pass', category: 'festival-passes', faceValuePaise: 1_200_000, units: 10, description: 'Three-day VIP with lounge access.' },
  { code: 'RAGA-27-WKND', name: 'Midnight Raga Weekender 2027: Weekend Pass', category: 'festival-passes', faceValuePaise: 450_000, units: 20, description: 'Two-night classical fusion weekender.' },
  // Face ₹2,000 at 1.20x gives the ₹2,400 cap used as the example in the project brief.
  { code: 'ARENA-27-FINAL-B', name: 'Arena Cup Final 2027: Block B Ticket', category: 'event-tickets', faceValuePaise: 200_000, units: 20, description: 'Block B, standard seating.' },
  { code: 'ARENA-27-FINAL-A', name: 'Arena Cup Final 2027: Block A Ticket', category: 'event-tickets', faceValuePaise: 500_000, units: 10, description: 'Block A, premium seating.' },
  // Per-instrument override: 2.00x instead of the category's 1.50x.
  { code: 'GENESIS-001', name: 'Darkhold Genesis Edition: Collector Print', category: 'collectibles', faceValuePaise: 150_000, maxResaleBpsOverride: 20_000, units: 10, description: 'Numbered limited-run art print.' },
];

const DEMO_USERS = [1, 2, 3, 4].map((n) => ({
  username: `demo_trader_${n}`,
  email: `demo.trader${n}@darkhold.local`,
  fullName: `Demo Trader ${n} (seed data)`,
}));

/**
 * Idempotent: safe to run many times. It only inserts what is missing and never
 * overwrites changes an admin made (e.g. a new collar multiplier).
 */
export async function runSeed({ demoPassword = DEFAULT_DEMO_PASSWORD } = {}) {
  const summary = { categories: 0, instruments: 0, users: 0, fundedUsers: 0, unitsMinted: 0 };

  for (const category of CATEGORIES) {
    const { slug, ...fields } = category;
    const result = await Category.updateOne(
      { slug },
      { $setOnInsert: { ...fields, isSeed: true } },
      { upsert: true }
    );
    summary.categories += result.upsertedCount;
  }
  const categories = await Category.find({ slug: { $in: CATEGORIES.map((c) => c.slug) } }).lean();
  const categoryIdBySlug = new Map(categories.map((c) => [c.slug, c._id]));

  for (const item of INSTRUMENTS) {
    const result = await Instrument.updateOne(
      { code: item.code },
      {
        $setOnInsert: {
          name: item.name,
          description: item.description,
          categoryId: categoryIdBySlug.get(item.category),
          faceValuePaise: item.faceValuePaise,
          tickSizePaise: DEFAULT_TICK_SIZE_PAISE,
          maxResaleBpsOverride: item.maxResaleBpsOverride ?? null,
          status: INSTRUMENT_STATUS.ACTIVE,
          serialCounter: 0,
          isSeed: true,
        },
      },
      { upsert: true }
    );
    summary.instruments += result.upsertedCount;
  }

  // Demo traders (each user and their wallet are created together).
  let passwordHash = null;
  const demoUsers = [];
  for (const demo of DEMO_USERS) {
    let user = await User.findOne({ username: demo.username }).select('_id').lean();
    if (!user) {
      passwordHash ??= await bcrypt.hash(demoPassword, env.BCRYPT_ROUNDS);
      user = await runInTransaction(async (session) => {
        const [created] = await User.create([{ ...demo, passwordHash }], { session });
        await createWallet(created._id, session);
        return created;
      });
      summary.users += 1;
    }
    demoUsers.push(user);
  }

  // Demo funds, through the real ledger. The uniqueRef makes this happen once per user.
  for (const user of demoUsers) {
    try {
      await runInTransaction(async (session) => {
        await ensureWallet(user._id, session);
        await postTransfers(
          {
            type: TX_TYPE.DEPOSIT,
            uniqueRef: `seed-fund:${user._id}`,
            transfers: [
              {
                from: ACCOUNT.EXTERNAL_BANK,
                to: ACCOUNT.userAvailable(String(user._id)),
                amountPaise: DEMO_FUNDING_PAISE,
              },
            ],
            description: 'Seed data: demo funds',
          },
          session
        );
      });
      summary.fundedUsers += 1;
    } catch (err) {
      if (err?.code !== 'DUPLICATE_LEDGER_TRANSACTION') throw err;
    }
  }

  // Demo tickets, shared between the demo traders. Only on the first run.
  for (const item of INSTRUMENTS) {
    const instrument = await Instrument.findOne({ code: item.code }).lean();
    if (instrument.serialCounter > 0) continue;

    const base = Math.floor(item.units / demoUsers.length);
    const remainder = item.units % demoUsers.length;
    for (const [index, user] of demoUsers.entries()) {
      const quantity = base + (index < remainder ? 1 : 0);
      if (quantity === 0) continue;
      await runInTransaction((session) =>
        grantUnitsInSession(
          { instrumentId: instrument._id, userId: user._id, quantity, isSeed: true },
          session
        )
      );
      summary.unitsMinted += quantity;
    }
  }

  return summary;
}