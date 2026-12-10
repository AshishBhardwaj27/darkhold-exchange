import mongoose from 'mongoose';
import { User } from './user.model.js';
import { AppError } from '../../utils/AppError.js';

/** The ONLY shape of a user that ever leaves the backend. No hash, no tokenVersion. */
export function toPublicUser(user) {
  return {
    id: String(user._id),
    email: user.email,
    username: user.username,
    fullName: user.fullName,
    phone: user.phone ?? null,
    role: user.role,
    createdAt: user.createdAt,
  };
}

/** Used by the authenticate middleware on every protected request. */
export async function findAuthUserById(id) {
  if (!mongoose.isValidObjectId(id)) return null;
  return User.findById(id)
    .select('email username fullName phone role status tokenVersion createdAt')
    .lean();
}

export async function getProfile(id) {
  const user = await User.findById(id).lean();
  if (!user) throw AppError.notFound('User not found', 'USER_NOT_FOUND');
  return toPublicUser(user);
}

export async function updateProfile(id, patch) {
  const result = await User.updateOne({ _id: id }, { $set: patch }, { runValidators: true });
  if (result.matchedCount === 0) throw AppError.notFound('User not found', 'USER_NOT_FOUND');
  return getProfile(id);
}