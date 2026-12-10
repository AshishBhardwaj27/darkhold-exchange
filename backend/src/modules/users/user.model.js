import mongoose from 'mongoose';
import { ROLE, USER_STATUS } from './user.constants.js';

const userSchema = new mongoose.Schema(
  {
    email: {
      type: String,
      required: true,
      unique: true,
      lowercase: true,
      trim: true,
      maxlength: 254,
    },
    username: {
      type: String,
      required: true,
      unique: true,
      lowercase: true,
      trim: true,
      minlength: 3,
      maxlength: 20,
    },
    // select: false means queries do NOT return the hash unless you explicitly ask for it.
    passwordHash: { type: String, required: true, select: false },
    fullName: { type: String, required: true, trim: true, minlength: 2, maxlength: 80 },
    phone: { type: String, trim: true, default: null },
    role: { type: String, enum: Object.values(ROLE), default: ROLE.USER, required: true },
    status: {
      type: String,
      enum: Object.values(USER_STATUS),
      default: USER_STATUS.ACTIVE,
      required: true,
    },
    // Incremented on logout. Tokens carrying an older value are rejected.
    tokenVersion: { type: Number, default: 0 },
  },
  { timestamps: true, versionKey: false }
);

export const User = mongoose.model('User', userSchema);