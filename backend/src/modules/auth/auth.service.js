import { randomUUID } from 'node:crypto';
import bcrypt from 'bcryptjs';
import { env } from '../../config/env.js';
import { AppError } from '../../utils/AppError.js';
import { User } from '../users/user.model.js';
import { USER_STATUS } from '../users/user.constants.js';
import { toPublicUser } from '../users/users.service.js';
import { signAccessToken } from './token.js';

// Compared against when the email is unknown, so "no such user" and "wrong password"
// take about the same time and an attacker cannot tell the difference.
const DUMMY_HASH = bcrypt.hashSync(randomUUID(), env.BCRYPT_ROUNDS);

function conflictFromDuplicateKey(err) {
  const field = Object.keys(err.keyPattern ?? {})[0];
  if (field === 'email') {
    return AppError.conflict('An account with this email already exists', 'EMAIL_TAKEN');
  }
  if (field === 'username') {
    return AppError.conflict('This username is already taken', 'USERNAME_TAKEN');
  }
  return AppError.conflict('Account already exists', 'CONFLICT');
}

export async function register({ email, username, password, fullName, phone }) {
  const passwordHash = await bcrypt.hash(password, env.BCRYPT_ROUNDS);

  let user;
  try {
    // role is never taken from input: every self-registered account is a USER.
    user = await User.create({ email, username, passwordHash, fullName, phone });
  } catch (err) {
    // We rely on the unique indexes instead of "check then insert",
    // because two simultaneous requests could both pass such a check.
    if (err?.code === 11000) throw conflictFromDuplicateKey(err);
    throw err;
  }

  return { user: toPublicUser(user), token: signAccessToken(user) };
}

export async function login({ email, password }) {
  const user = await User.findOne({ email }).select('+passwordHash');

  const passwordOk = await bcrypt.compare(password, user?.passwordHash ?? DUMMY_HASH);
  if (!user || !passwordOk) {
    throw AppError.unauthorized('Invalid email or password', 'INVALID_CREDENTIALS');
  }
  if (user.status !== USER_STATUS.ACTIVE) {
    throw AppError.forbidden('This account is suspended', 'ACCOUNT_SUSPENDED');
  }

  return { user: toPublicUser(user), token: signAccessToken(user) };
}

/** Invalidates every token this user currently holds. */
export async function logout(userId) {
  await User.updateOne({ _id: userId }, { $inc: { tokenVersion: 1 } });
}