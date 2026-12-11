import { z } from 'zod';
import { objectIdSchema, limitSchema } from '../../utils/zodHelpers.js';
import { ROLE, USER_STATUS } from '../users/user.constants.js';

export const listUsersQuerySchema = z
  .object({
    q: z.string().trim().min(1).max(50).optional(),
    role: z.enum(Object.values(ROLE)).optional(),
    status: z.enum(Object.values(USER_STATUS)).optional(),
    limit: limitSchema(20, 100),
    cursor: objectIdSchema.optional(),
  })
  .strict();

export const setUserStatusBodySchema = z
  .object({ status: z.enum(Object.values(USER_STATUS)) })
  .strict();

export const listAuditQuerySchema = z
  .object({
    action: z.string().trim().min(1).max(60).optional(),
    entityType: z.string().trim().min(1).max(60).optional(),
    actorId: objectIdSchema.optional(),
    limit: limitSchema(20, 100),
    cursor: objectIdSchema.optional(),
  })
  .strict();

export const listRejectedQuerySchema = z
  .object({
    reasonCode: z.string().trim().min(1).max(60).optional(),
    instrumentId: objectIdSchema.optional(),
    limit: limitSchema(20, 100),
    cursor: objectIdSchema.optional(),
  })
  .strict();