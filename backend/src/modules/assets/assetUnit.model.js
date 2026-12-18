import mongoose from 'mongoose';
import { UNIT_STATUS } from './assets.constants.js';

const assetUnitSchema = new mongoose.Schema(
  {
    instrumentId: { type: mongoose.Schema.Types.ObjectId, ref: 'Instrument', required: true },
    serialNumber: { type: String, required: true, unique: true, immutable: true },
    ownerId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    status: { type: String, enum: Object.values(UNIT_STATUS), default: UNIT_STATUS.OWNED, required: true },
    // Which open order / auction is holding this unit (used from M5 on).
    lockedByOrderId: { type: mongoose.Schema.Types.ObjectId, default: null },
    lockedByAuctionId: { type: mongoose.Schema.Types.ObjectId, default: null },
    isSeed: { type: Boolean, default: false },
  },
  { collection: 'asset_units', timestamps: true, versionKey: false }
);

assetUnitSchema.index({ ownerId: 1, instrumentId: 1, status: 1 });
assetUnitSchema.index({ ownerId: 1, instrumentId: 1, status: 1, _id: 1 }); // supports oldest free ticket selection
assetUnitSchema.index({ instrumentId: 1, status: 1 });
assetUnitSchema.index({ ownerId: 1, _id: -1 });

// Finds "the tickets held by this order" quickly (only indexes tickets that are locked).
// "Which tickets does this order / auction hold?" Ordinary indexes on purpose: MongoDB only uses a partial index
// when it can prove the query matches the index's filter, and these lookups must never scan every ticket.
assetUnitSchema.index({ lockedByOrderId: 1, status: 1 });
assetUnitSchema.index({ lockedByAuctionId: 1, status: 1 });

export const AssetUnit = mongoose.model('AssetUnit', assetUnitSchema);