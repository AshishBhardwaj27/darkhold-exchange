import mongoose from 'mongoose';

const auditLogSchema = new mongoose.Schema(
  {
    actorId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    action: { type: String, required: true },
    entityType: { type: String, required: true },
    entityId: { type: String, required: true },
    meta: { type: mongoose.Schema.Types.Mixed, default: undefined },
    ip: { type: String, default: null },
    requestId: { type: String, default: null },
  },
  { collection: 'audit_logs', timestamps: { createdAt: true, updatedAt: false }, versionKey: false }
);

auditLogSchema.index({ entityType: 1, entityId: 1 });
auditLogSchema.index({ actorId: 1, _id: -1 });

export const AuditLog = mongoose.model('AuditLog', auditLogSchema);