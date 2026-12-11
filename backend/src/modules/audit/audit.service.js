import { AuditLog } from './audit.model.js';

/** Pass the session so the audit record commits (or rolls back) with the action itself. */
export async function recordAudit(
  { actorId = null, action, entityType, entityId, meta, ip = null, requestId = null },
  session
) {
  await AuditLog.create(
    [{ actorId, action, entityType, entityId: String(entityId), meta, ip, requestId }],
    { session }
  );
}