import mongoose from 'mongoose';

const objectId = (ref) => ({ type: mongoose.Schema.Types.ObjectId, ref, required: true });

const tradeSchema = new mongoose.Schema(
  {
    instrumentId: objectId('Instrument'),
    sequence: { type: Number, required: true, min: 1 }, // per-market trade number
    pricePaise: { type: Number, required: true, min: 1 },
    quantity: { type: Number, required: true, min: 1 },
    buyOrderId: objectId('Order'),
    sellOrderId: objectId('Order'),
    buyerId: objectId('User'),
    sellerId: objectId('User'),
    takerOrderId: objectId('Order'),
    takerSide: { type: String, required: true },
    unitIds: [{ type: mongoose.Schema.Types.ObjectId, ref: 'AssetUnit' }],
    ledgerTxnId: objectId('LedgerTransaction'),
    // REAL = produced by the matching engine. SIMULATED is reserved for demo bots (never mixed with real data).
    source: { type: String, enum: ['REAL', 'SIMULATED'], default: 'REAL' },
    executedAt: { type: Date, required: true },
  },
  { collection: 'trades', timestamps: false, versionKey: false }
);

tradeSchema.index({ instrumentId: 1, sequence: 1 }, { unique: true });
tradeSchema.index({ ledgerTxnId: 1 }, { unique: true });
tradeSchema.index({ instrumentId: 1, _id: -1 });
tradeSchema.index({ buyerId: 1, _id: -1 });
tradeSchema.index({ sellerId: 1, _id: -1 });
tradeSchema.index({ buyOrderId: 1 });
tradeSchema.index({ sellOrderId: 1 });
tradeSchema.index({ instrumentId: 1, source: 1, executedAt: -1 });
export const Trade = mongoose.model('Trade', tradeSchema);