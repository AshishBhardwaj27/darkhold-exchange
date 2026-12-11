import mongoose from 'mongoose';

// One row per order the exchange refused (price collar, insufficient funds, ...).
const rejectedOrderSchema = new mongoose.Schema(
  {
    userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    instrumentId: { type: mongoose.Schema.Types.ObjectId, ref: 'Instrument', default: null },
    side: { type: String, default: null },
    type: { type: String, default: null },
    pricePaise: { type: Number, default: null },
    quantity: { type: Number, default: null },
    reasonCode: { type: String, required: true },
    message: { type: String, default: '' },
    details: { type: mongoose.Schema.Types.Mixed, default: undefined },
  },
  { collection: 'rejected_orders', timestamps: { createdAt: true, updatedAt: false }, versionKey: false }
);

rejectedOrderSchema.index({ createdAt: -1 });
rejectedOrderSchema.index({ reasonCode: 1, createdAt: -1 });
rejectedOrderSchema.index({ instrumentId: 1, createdAt: -1 });

export const RejectedOrder = mongoose.model('RejectedOrder', rejectedOrderSchema);