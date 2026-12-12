import { Router } from 'express';
import { z } from 'zod';
import { validate } from '../../middleware/validate.js';
import { idParamsSchema, limitSchema } from '../../utils/zodHelpers.js';
import * as controller from './marketData.controller.js';

const bookQuerySchema = z.object({ depth: limitSchema(10, 50) }).strict();

const router = Router();

// Public: anyone can look at an order book.
router.get('/:id/book', validate({ params: idParamsSchema, query: bookQuerySchema }), controller.book);

export default router;