import mongoose from 'mongoose';
import { MIN_MULTIPLIER_BPS, MAX_MULTIPLIER_BPS, DEFAULT_MULTIPLIER_BPS } from './assets.constants.js';

const categorySchema = new mongoose.Schema(
  {
    slug: { type: String, required: true, unique: true, lowercase: true, trim: true },
    name: { type: String, required: true, trim: true, minlength: 2, maxlength: 60 },
    description: { type: String, default: '', trim: true, maxlength: 300 },
    // The default collar for every instrument in this category.
    maxResaleBps: {
      type: Number,
      required: true,
      default: DEFAULT_MULTIPLIER_BPS,
      min: MIN_MULTIPLIER_BPS,
      max: MAX_MULTIPLIER_BPS,
      validate: { validator: Number.isInteger, message: 'maxResaleBps must be an integer' },
    },
    isSeed: { type: Boolean, default: false },
  },
  { collection: 'categories', timestamps: true, versionKey: false }
);

export const Category = mongoose.model('Category', categorySchema);