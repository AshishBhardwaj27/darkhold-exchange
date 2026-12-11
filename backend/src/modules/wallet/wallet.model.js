import mongoose from 'mongoose';

const paise = {
  type: Number,
  required: true,
  default: 0,
  min: 0,
  validate: { validator: Number.isSafeInteger, message: 'must be an integer number of paise' },
};

const walletSchema = new mongoose.Schema(
  {
    userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, unique: true },
    availablePaise: paise, // free to spend or withdraw
    lockedPaise: paise, // reserved by open buy orders
  },
  { collection: 'wallets', timestamps: true, versionKey: false }
);

export const Wallet = mongoose.model('Wallet', walletSchema);