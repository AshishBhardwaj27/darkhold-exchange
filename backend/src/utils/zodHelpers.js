import { z } from 'zod';

export const objectIdSchema = z.string().regex(/^[a-f0-9]{24}$/, 'must be a 24-character hex id');

export const idParamsSchema = z.object({ id: objectIdSchema }).strict();

export const limitSchema = (defaultValue = 20, max = 100) =>
  z.coerce.number().int().min(1).max(max).default(defaultValue);

export const hasAtLeastOneField = (body) => Object.keys(body).length > 0;
export const AT_LEAST_ONE_FIELD = 'Provide at least one field to update';