import { z } from 'zod';
import { limitSchema } from '../../utils/zodHelpers.js';

export const bookQuerySchema = z.object({ depth: limitSchema(10, 50) }).strict();
export const depthQuerySchema = z.object({ levels: limitSchema(20, 50) }).strict();
export const tradesQuerySchema = z
  .object({
    limit: limitSchema(30, 100),
    cursor: z.coerce.number().int().min(1).optional(), // a trade sequence number: "older than this"
  })
  .strict();