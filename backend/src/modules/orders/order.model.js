import mongoose from 'mongoose';
import { ORDER_STATUS, SIDE, ORDER_TYPE } from './orders.constants.js';

const wholeNumber = { validator: Number.isSafeInteger, message: 'must be an integer' };

const orderSchema = new mongoose.Schema(
  {
    userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    instrumentId: { type: mongoose.Schema.Types.ObjectId, ref: 'Instrument', required: true },
    side: { type: String, enum: Object.values(SIDE), required: true },
    type: { type: String, enum: Object.values(ORDER_TYPE), required: true },
    pricePaise: { type: Number, default: null, validate: { validator: (v) => v === null || Number.isSafeInteger(v), message: 'must be an integer' } },
    quantity: { type: Number, required: true, min: 1, validate: wholeNumber },
    filledQuantity: { type: Number, default: 0, min: 0, validate: wholeNumber },
    status: { type: String, enum: Object.values(ORDER_STATUS), default: ORDER_STATUS.ACCEPTED, required: true },
    cancelReason: { type: String, default: null },
    // Per-market arrival number. Persisted time priority: rebuilding the book replays this order.
    sequence: { type: Number, required: true, min: 0, validate: wholeNumber },
    // BUY orders only: paise reserved per unit (the limit price, or the collar cap for market orders).
    reservePricePaise: { type: Number, default: null },
  },
  { collection: 'orders', timestamps: true, versionKey: false }
);

orderSchema.index({ instrumentId: 1, sequence: 1 }, { unique: true });
orderSchema.index({ instrumentId: 1, status: 1, sequence: 1 });
orderSchema.index({ userId: 1, _id: -1 });
orderSchema.index({ userId: 1, status: 1 });

export const Order = mongoose.model('Order', orderSchema);