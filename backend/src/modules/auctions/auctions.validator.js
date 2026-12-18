import { z } from 'zod';
import { objectIdSchema, limitSchema } from '../../utils/zodHelpers.js';
import { MAX_ORDER_PRICE_PAISE } from '../orders/orders.constants.js';
import { AUCTION_LIMITS, AUCTION_STATUS } from './auctions.constants.js';

const price = z.number().int().min(1).max(MAX_ORDER_PRICE_PAISE);

// Shape checks only. The market's rules (price step, cap, minimum) are checked by the service, with clear messages.
export const createAuctionBodySchema = z
  .object({
    instrumentId: objectIdSchema,
    quantity: z.number().int().min(AUCTION_LIMITS.MIN_QUANTITY).max(AUCTION_LIMITS.MAX_QUANTITY),
    startPricePaise: price,
    minPricePaise: price,
    decrementPaise: price,
    intervalSeconds: z.number().int().min(1).max(AUCTION_LIMITS.MAX_INTERVAL_SECONDS),
  })
  .strict();

const statusSchema = z.enum(Object.values(AUCTION_STATUS));

export const listAuctionsQuerySchema = z
  .object({
    status: statusSchema.default(AUCTION_STATUS.ACTIVE),
    instrumentId: objectIdSchema.optional(),
    limit: limitSchema(20, 100),
    cursor: objectIdSchema.optional(),
  })
  .strict();

export const listMyAuctionsQuerySchema = z
  .object({
    role: z.enum(['seller', 'buyer', 'all']).default('all'),
    status: statusSchema.optional(),
    limit: limitSchema(20, 100),
    cursor: objectIdSchema.optional(),
  })
  .strict();