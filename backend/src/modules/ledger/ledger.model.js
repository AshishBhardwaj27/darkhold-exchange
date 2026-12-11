import mongoose from 'mongoose';
import { TX_TYPE, ENTRY_DIRECTION } from './ledger.constants.js';

// Ledger documents are never updated: immutable fields, and no update code exists.
const ledgerTransactionSchema = new mongoose.Schema(
  {
    type: { type: String, enum: Object.values(TX_TYPE), required: true, immutable: true },
    // Business key that makes a financial operation happen at most once,
    // e.g. "deposit:<userId>:<idempotencyKey>" or "settle:<tradeId>".
    uniqueRef: { type: String, required: true, unique: true, immutable: true },
    actorId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null, immutable: true },
    description: { type: String, default: '', immutable: true },
    meta: { type: mongoose.Schema.Types.Mixed, default: undefined, immutable: true },
  },
  {
    collection: 'ledger_transactions',
    timestamps: { createdAt: true, updatedAt: false },
    versionKey: false,
  }
);

const ledgerEntrySchema = new mongoose.Schema(
  {
    transactionId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'LedgerTransaction',
      required: true,
      immutable: true,
    },
    account: { type: String, required: true, immutable: true },
    direction: { type: String, enum: Object.values(ENTRY_DIRECTION), required: true, immutable: true },
    amountPaise: {
      type: Number,
      required: true,
      min: 1,
      immutable: true,
      validate: { validator: Number.isSafeInteger, message: 'amountPaise must be an integer' },
    },
  },
  {
    collection: 'ledger_entries',
    timestamps: { createdAt: true, updatedAt: false },
    versionKey: false,
  }
);

ledgerEntrySchema.index({ transactionId: 1 });
ledgerEntrySchema.index({ account: 1, _id: -1 }); // transaction history per account

export const LedgerTransaction = mongoose.model('LedgerTransaction', ledgerTransactionSchema);
export const LedgerEntry = mongoose.model('LedgerEntry', ledgerEntrySchema);