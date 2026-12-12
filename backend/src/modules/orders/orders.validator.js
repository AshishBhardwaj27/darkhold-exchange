import { z } from 'zod';
import { objectIdSchema } from '../../utils/zodHelpers.js';
import { SIDE, ORDER_TYPE, MAX_ORDER_QUANTITY, MAX_ORDER_PRICE_PAISE } from './orders.constants.js';

// The client only says WHAT it wants. It never sends balances, ownership or fees.
export const placeOrderBodySchema = z
  .object({
    instrumentId: objectIdSchema,
    side: z.enum(Object.values(SIDE)),
    type: z.enum(Object.values(ORDER_TYPE)),
    pricePaise: z.number().int().min(1).max(MAX_ORDER_PRICE_PAISE).optional(),
    quantity: z.number().int().min(1).max(MAX_ORDER_QUANTITY),
  })
  .strict()
  .superRefine((body, ctx) => {
    if (body.type === ORDER_TYPE.LIMIT && body.pricePaise === undefined) {
      ctx.addIssue({ code: 'custom', message: 'pricePaise is required for LIMIT orders', path: ['pricePaise'] });
    }
    if (body.type === ORDER_TYPE.MARKET && body.pricePaise !== undefined) {
      ctx.addIssue({ code: 'custom', message: 'MARKET orders must not include pricePaise', path: ['pricePaise'] });
    }
  });