import { AppError } from '../utils/AppError.js';
import { verifyAccessToken } from '../modules/auth/token.js';
import { findAuthUserById, toPublicUser } from '../modules/users/users.service.js';
import { USER_STATUS } from '../modules/users/user.constants.js';

/** Requires a valid Bearer token. Sets req.user for the handlers that follow. */
export async function authenticate(req, res, next) {
  const parts = (req.get('authorization') ?? '').split(' ');
  if (parts.length !== 2 || parts[0] !== 'Bearer' || parts[1] === '') {
    throw AppError.unauthorized('Missing or malformed Authorization header', 'AUTH_REQUIRED');
  }

  const payload = verifyAccessToken(parts[1]);

  // The database is the source of truth for role, status and logout state.
  const user = await findAuthUserById(payload.sub);
  if (!user || user.tokenVersion !== payload.tv) {
    throw AppError.unauthorized('Session is no longer valid. Please log in again.', 'SESSION_REVOKED');
  }
  if (user.status !== USER_STATUS.ACTIVE) {
    throw AppError.forbidden('This account is suspended', 'ACCOUNT_SUSPENDED');
  }

  req.user = toPublicUser(user);
  next();
}