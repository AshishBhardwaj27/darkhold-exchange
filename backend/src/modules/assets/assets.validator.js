import { z } from 'zod';
import { objectIdSchema, limitSchema, hasAtLeastOneField, AT_LEAST_ONE_FIELD } from '../../utils/zodHelpers.js';
import {
  INSTRUMENT_STATUS,
  UNIT_STATUS,
  MIN_MULTIPLIER_BPS,
  MAX_MULTIPLIER_BPS,
  DEFAULT_TICK_SIZE_PAISE,
  MAX_GRANT_QUANTITY,
} from './assets.constants.js';

const slugSchema = z
  .string()
  .trim()
  .toLowerCase()
  .regex(/^[a-z0-9]+(-[a-z0-9]+)*$/, 'Slug may contain lowercase letters, numbers and single hyphens')
  .min(2)
  .max(40);

const bpsSchema = z
  .number()
  .int('Multiplier must be a whole number of basis points (12000 = 1.20x)')
  .min(MIN_MULTIPLIER_BPS, 'Multiplier cannot be below 1.00x (10000)')
  .max(MAX_MULTIPLIER_BPS, 'Multiplier cannot exceed 5.00x (50000)');

// ---- public queries ----

export const listInstrumentsQuerySchema = z
  .object({
    q: z.string().trim().min(1).max(50).optional(),
    category: slugSchema.optional(),
    status: z.enum(Object.values(INSTRUMENT_STATUS)).optional(),
    limit: limitSchema(20, 100),
    cursor: objectIdSchema.optional(),
  })
  .strict();

export const listUnitsQuerySchema = z
  .object({
    instrumentId: objectIdSchema.optional(),
    status: z.enum(Object.values(UNIT_STATUS)).optional(),
    limit: limitSchema(20, 100),
    cursor: objectIdSchema.optional(),
  })
  .strict();

// ---- admin bodies ----

export const createCategoryBodySchema = z
  .object({
    slug: slugSchema,
    name: z.string().trim().min(2).max(60),
    description: z.string().trim().max(300).optional(),
    maxResaleBps: bpsSchema.optional(),
  })
  .strict();

export const updateCategoryBodySchema = z
  .object({
    name: z.string().trim().min(2).max(60),
    description: z.string().trim().max(300),
    maxResaleBps: bpsSchema,
  })
  .partial()
  .strict()
  .refine(hasAtLeastOneField, AT_LEAST_ONE_FIELD);

export const createInstrumentBodySchema = z
  .object({
    code: z
      .string()
      .trim()
      .toUpperCase()
      .regex(/^[A-Z0-9]+(-[A-Z0-9]+)*$/, 'Code may contain letters, numbers and single hyphens')
      .min(3)
      .max(24),
    name: z.string().trim().min(3).max(100),
    description: z.string().trim().max(2000).optional(),
    categoryId: objectIdSchema,
    faceValuePaise: z.number().int().min(100).max(100_000_000),
    tickSizePaise: z.number().int().min(1).max(100_000).optional(),
    maxResaleBpsOverride: bpsSchema.nullable().optional(),
  })
  .strict()
  .refine((body) => body.faceValuePaise % (body.tickSizePaise ?? DEFAULT_TICK_SIZE_PAISE) === 0, {
    message: 'faceValuePaise must be a multiple of tickSizePaise',
    path: ['faceValuePaise'],
  });

// Face value, code, category and tick size are deliberately NOT editable.
export const updateInstrumentBodySchema = z
  .object({
    name: z.string().trim().min(3).max(100),
    description: z.string().trim().max(2000),
    maxResaleBpsOverride: bpsSchema.nullable(),
  })
  .partial()
  .strict()
  .refine(hasAtLeastOneField, AT_LEAST_ONE_FIELD);

export const grantUnitsBodySchema = z
  .object({
    userId: objectIdSchema,
    quantity: z.number().int().min(1).max(MAX_GRANT_QUANTITY),
  })
  .strict();