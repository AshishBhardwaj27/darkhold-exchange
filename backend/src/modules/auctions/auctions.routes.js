import { Router } from 'express';
import { authenticate } from '../../middleware/auth.js';
import { validate } from '../../middleware/validate.js';
import { requireIdempotencyKey } from '../../middleware/idempotency.js';
import { idParamsSchema } from '../../utils/zodHelpers.js';
import { createAuctionBodySchema, listAuctionsQuerySchema, listMyAuctionsQuerySchema } from './auctions.validator.js';
import * as controller from './auctions.controller.js';

const router = Router();

// Public: anyone can watch auctions.
router.get('/', validate({ query: listAuctionsQuerySchema }), controller.list);

// "/mine" must come before "/:id".
router.get('/mine', authenticate, validate({ query: listMyAuctionsQuerySchema }), controller.listMine);
router.get('/:id', validate({ params: idParamsSchema }), controller.getOne);

// Order matters: validate the body first, then fingerprint it for idempotency.
router.post('/', authenticate, validate({ body: createAuctionBodySchema }), requireIdempotencyKey, controller.create);
router.post('/:id/accept', authenticate, validate({ params: idParamsSchema }), requireIdempotencyKey, controller.accept);
router.delete('/:id', authenticate, validate({ params: idParamsSchema }), controller.cancel);

export default router;