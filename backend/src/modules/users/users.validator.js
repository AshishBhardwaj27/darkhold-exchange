import { z } from 'zod';

export const phoneSchema = z
  .string()
  .trim()
  .regex(/^\+?[0-9]{7,15}$/, 'Phone must be 7-15 digits, optionally starting with +');

export const fullNameSchema = z
  .string()
  .trim()
  .min(2, 'Full name must be at least 2 characters')
  .max(80, 'Full name must be at most 80 characters');

// strict() rejects unknown fields, so { role: "ADMIN" } or { email: ... } is an error.
export const updateProfileBodySchema = z
  .object({
    fullName: fullNameSchema,
    phone: phoneSchema.nullable(), // null clears the phone number
  })
  .partial()
  .strict()
  .refine((body) => Object.keys(body).length > 0, 'Provide at least one field to update');