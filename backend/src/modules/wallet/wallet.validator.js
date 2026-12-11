import { z } from 'zod';
import { MIN_WALLET_OPERATION_PAISE, MAX_WALLET_OPERATION_PAISE } from './wallet.constants.js';

export const amountBodySchema = z
  .object({
    amountPaise: z
      .number()
      .int('amountPaise must be a whole number of paise')
      .min(MIN_WALLET_OPERATION_PAISE, 'Minimum amount is ₹1 (100 paise)')
      .max(MAX_WALLET_OPERATION_PAISE, 'Maximum amount per operation is ₹10,00,000'),
  })
  .strict();

export const listTransactionsQuerySchema = z
  .object({
    limit: z.coerce.number().int().min(1).max(100).default(20),
    cursor: z
      .string()
      .regex(/^[a-f0-9]{24}$/, 'cursor must be a 24-character hex id')
      .optional(),
  })
  .strict();