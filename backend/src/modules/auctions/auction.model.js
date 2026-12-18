import mongoose from 'mongoose';
import { AUCTION_STATUS } from './auctions.constants.js';

const paise = { type: Number, validate: { validator: (value) => value == null || Number.isSafeInteger(value), message: '{PATH} must be an integer' } };
const objectId = (ref, extra = {}) => ({ type: mongoose.Schema.Types.ObjectId, ref, ...extra });

const auctionSchema = new mongoose.Schema(
  {
    sellerId: objectId('User', { required: true }),
    instrumentId: objectId('Instrument', { required: true }),
    quantity: { ...paise, required: true, min: 1 },

    // The terms. The current price is never stored: it is computed from these and the clock.
    startPricePaise: { ...paise, required: true, min: 1 },
    minPricePaise: { ...paise, required: true, min: 1 },
    decrementPaise: { ...paise, required: true, min: 1 },
    intervalSeconds: { ...paise, required: true, min: 1 },
    startsAt: { type: Date, required: true },
    endsAt: { type: Date, required: true },

    status: { type: String, enum: Object.values(AUCTION_STATUS), default: AUCTION_STATUS.ACTIVE, required: true },

    // Filled when the auction closes.
    buyerId: objectId('User', { default: null }),
    soldPricePaise: { ...paise, default: null },
    unitIds: { type: [mongoose.Schema.Types.ObjectId], default: [] },
    ledgerTxnId: objectId('LedgerTransaction', { default: null }),
    cancelledBy: objectId('User', { default: null }),
    closedAt: { type: Date, default: null },
  },
  { collection: 'auctions', timestamps: true, versionKey: false }
);

auctionSchema.index({ status: 1, endsAt: 1 }); // the expiry job
auctionSchema.index({ status: 1, _id: -1 }); // the public list
auctionSchema.index({ instrumentId: 1, status: 1, _id: -1 }); // one market's auctions
auctionSchema.index({ sellerId: 1, _id: -1 }); // my auctions as a seller
auctionSchema.index({ buyerId: 1, _id: -1 }, { partialFilterExpression: { buyerId: { $type: 'objectId' } } }); // as a buyer

export const Auction = mongoose.model('Auction', auctionSchema);
