import { Router } from 'express';
import { validate } from '../../middleware/validate.js';
import { idParamsSchema } from '../../utils/zodHelpers.js';
import { bookQuerySchema, depthQuerySchema, tradesQuerySchema } from './marketData.validator.js';
import * as controller from './marketData.controller.js';

const router = Router();

// All public: anyone can look at a market.
router.get('/summary', controller.summary);
router.get('/:id/book', validate({ params: idParamsSchema, query: bookQuerySchema }), controller.book);
router.get('/:id/depth', validate({ params: idParamsSchema, query: depthQuerySchema }), controller.depth);
router.get('/:id/ticker', validate({ params: idParamsSchema }), controller.ticker);
router.get('/:id/trades', validate({ params: idParamsSchema, query: tradesQuerySchema }), controller.trades);

export default router;