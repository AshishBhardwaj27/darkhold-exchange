import { z } from 'zod';
import { objectIdSchema, limitSchema } from '../../utils/zodHelpers.js';
import { ORDER_STATUS, SIDE } from './orders.constants.js';

export const listOrdersQuerySchema = z
  .object({
    view: z.enum(['all', 'open', 'history']).default('all'),
    status: z.enum(Object.values(ORDER_STATUS)).optional(),
    instrumentId: objectIdSchema.optional(),
    side: z.enum(Object.values(SIDE)).optional(),
    limit: limitSchema(20, 100),
    cursor: objectIdSchema.optional(),
  })
  .strict();

export const listMyTradesQuerySchema = z
  .object({
    side: z.enum(Object.values(SIDE)).optional(),
    instrumentId: objectIdSchema.optional(),
    limit: limitSchema(20, 100),
    cursor: objectIdSchema.optional(),
  })
  .strict();