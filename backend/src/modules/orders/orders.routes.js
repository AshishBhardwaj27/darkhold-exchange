import { Router } from 'express';
import { authenticate } from '../../middleware/auth.js';
import { validate } from '../../middleware/validate.js';
import { requireIdempotencyKey } from '../../middleware/idempotency.js';
import { idParamsSchema } from '../../utils/zodHelpers.js';
import { placeOrderBodySchema } from './orders.validator.js';
import { listOrdersQuerySchema } from './orders.history.validator.js';
import * as controller from './orders.controller.js';
import * as historyController from './orders.history.controller.js';

const router = Router();

router.use(authenticate);

router.get('/', validate({ query: listOrdersQuerySchema }), historyController.listOrders);
// Order matters: validate the body first, then fingerprint it for idempotency.
router.post('/', validate({ body: placeOrderBodySchema }), requireIdempotencyKey, controller.place);
router.get('/:id', validate({ params: idParamsSchema }), controller.getOne);
router.delete('/:id', validate({ params: idParamsSchema }), controller.cancel);

export default router;