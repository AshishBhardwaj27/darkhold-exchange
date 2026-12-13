import { User } from '../users/user.model.js';
import { USER_STATUS } from '../users/user.constants.js';
import { toPublicUser } from '../users/users.service.js';
import { AuditLog } from '../audit/audit.model.js';
import { recordAudit } from '../audit/audit.service.js';
import { verifyLedgerIntegrity } from '../ledger/ledger.integrity.js';
import { AppError } from '../../utils/AppError.js';
import { runInTransaction } from '../../utils/transaction.js';
import { emitSafely, EVENTS } from '../websocket/eventBus.js';

const escapeRegExp = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const toAdminUser = (user) => ({ ...toPublicUser(user), status: user.status });

export async function listUsers({ q, role, status, limit, cursor }) {
  const filter = {};
  if (role) filter.role = role;
  if (status) filter.status = status;
  if (q) {
    const pattern = new RegExp(escapeRegExp(q), 'i');
    filter.$or = [{ email: pattern }, { username: pattern }, { fullName: pattern }];
  }
  if (cursor) filter._id = { $lt: cursor };

  const rows = await User.find(filter).sort({ _id: -1 }).limit(limit + 1).lean();
  const hasMore = rows.length > limit;
  const page = hasMore ? rows.slice(0, limit) : rows;

  return {
    items: page.map(toAdminUser),
    nextCursor: hasMore ? String(page[page.length - 1]._id) : null,
  };
}

export async function setUserStatus({ targetId, status, actor }) {
  if (targetId === actor.id) {
    throw AppError.unprocessable('You cannot change your own account status', 'CANNOT_MODIFY_SELF');
  }

  const updated = await runInTransaction(async (session) => {
    const target = await User.findById(targetId).session(session);
    if (!target) throw AppError.notFound('User not found', 'USER_NOT_FOUND');

    const previous = target.status;
    target.status = status;
    // Suspending also ends every session they currently have.
    if (status === USER_STATUS.SUSPENDED && previous !== USER_STATUS.SUSPENDED) {
      target.tokenVersion += 1;
    }
    await target.save({ session });

    await recordAudit(
      {
        actorId: actor.id,
        action: 'USER_STATUS_CHANGED',
        entityType: 'User',
        entityId: targetId,
        meta: { from: previous, to: status },
        ...actor.context,
      },
      session
    );
    return toAdminUser(target);
  });

  if (status === USER_STATUS.SUSPENDED) emitSafely(EVENTS.USER_SESSIONS_REVOKED, { userId: targetId });
  return updated;
}

export async function listAuditLogs({ action, entityType, actorId, limit, cursor }) {
  const filter = {};
  if (action) filter.action = action;
  if (entityType) filter.entityType = entityType;
  if (actorId) filter.actorId = actorId;
  if (cursor) filter._id = { $lt: cursor };

  const rows = await AuditLog.find(filter).sort({ _id: -1 }).limit(limit + 1).lean();
  const hasMore = rows.length > limit;
  const page = hasMore ? rows.slice(0, limit) : rows;

  return {
    items: page.map((row) => ({
      id: String(row._id),
      actorId: row.actorId ? String(row.actorId) : null,
      action: row.action,
      entityType: row.entityType,
      entityId: row.entityId,
      meta: row.meta ?? null,
      ip: row.ip,
      requestId: row.requestId,
      createdAt: row.createdAt,
    })),
    nextCursor: hasMore ? String(page[page.length - 1]._id) : null,
  };
}

// Reads the whole ledger, so it is admin-only and meant for occasional checks.
export const getLedgerIntegrity = () => verifyLedgerIntegrity();