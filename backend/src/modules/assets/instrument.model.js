import mongoose from 'mongoose';
import {
  INSTRUMENT_STATUS,
  MIN_MULTIPLIER_BPS,
  MAX_MULTIPLIER_BPS,
  DEFAULT_TICK_SIZE_PAISE,
} from './assets.constants.js';

const wholePaise = {
  validator: Number.isSafeInteger,
  message: 'must be an integer number of paise',
};

const instrumentSchema = new mongoose.Schema(
  {
    // Short human-readable id, also the prefix of every unit's serial number.
    code: {
      type: String,
      required: true,
      unique: true,
      uppercase: true,
      trim: true,
      match: /^[A-Z0-9]+(-[A-Z0-9]+)*$/,
      minlength: 3,
      maxlength: 24,
    },
    name: { type: String, required: true, trim: true, minlength: 3, maxlength: 100 },
    description: { type: String, default: '', trim: true, maxlength: 2000 },
    categoryId: { type: mongoose.Schema.Types.ObjectId, ref: 'Category', required: true, index: true },
    faceValuePaise: { type: Number, required: true, min: 1, validate: wholePaise },
    // Optional per-item collar; null means "use the category's".
    maxResaleBpsOverride: {
      type: Number,
      default: null,
      min: MIN_MULTIPLIER_BPS,
      max: MAX_MULTIPLIER_BPS,
      validate: { validator: (v) => v === null || Number.isInteger(v), message: 'must be an integer' },
    },
    tickSizePaise: { type: Number, required: true, default: DEFAULT_TICK_SIZE_PAISE, min: 1, validate: wholePaise },
    status: { type: String, enum: Object.values(INSTRUMENT_STATUS), default: INSTRUMENT_STATUS.ACTIVE, required: true },
    // How many units have ever been minted. Source of the next serial number.
    serialCounter: { type: Number, default: 0, min: 0 },
    isSeed: { type: Boolean, default: false },
  },
  { collection: 'instruments', timestamps: true, versionKey: false }
);

// Synchronous hook: runs on create/save.
instrumentSchema.pre('validate', function checkTickAlignment() {
  if (this.faceValuePaise % this.tickSizePaise !== 0) {
    this.invalidate('faceValuePaise', 'faceValuePaise must be a multiple of tickSizePaise');
  }
});

instrumentSchema.index({ status: 1, _id: -1 });

export const Instrument = mongoose.model('Instrument', instrumentSchema);