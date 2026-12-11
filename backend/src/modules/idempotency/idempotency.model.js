import mongoose from 'mongoose';

const idempotencyRecordSchema = new mongoose.Schema(
  {
    userId: { type: mongoose.Schema.Types.ObjectId, required: true },
    key: { type: String, required: true },
    route: { type: String, required: true },
    requestHash: { type: String, required: true },
    responseStatus: { type: Number, required: true },
    responseBody: { type: mongoose.Schema.Types.Mixed, required: true },
    // MongoDB deletes the record 24 hours after creation (TTL index).
    createdAt: { type: Date, default: Date.now, expires: 60 * 60 * 24 },
  },
  { collection: 'idempotency_keys', versionKey: false }
);

idempotencyRecordSchema.index({ userId: 1, key: 1 }, { unique: true });

export const IdempotencyRecord = mongoose.model('IdempotencyRecord', idempotencyRecordSchema);