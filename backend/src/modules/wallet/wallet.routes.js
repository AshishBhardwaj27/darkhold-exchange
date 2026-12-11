import { Router } from 'express';
import { authenticate } from '../../middleware/auth.js';
import { validate } from '../../middleware/validate.js';
import { requireIdempotencyKey } from '../../middleware/idempotency.js';
import { amountBodySchema, listTransactionsQuerySchema } from './wallet.validator.js';
import * as walletController from './wallet.controller.js';

const router = Router();

router.use(authenticate);

router.get('/', walletController.getWallet);
router.get('/transactions', validate({ query: listTransactionsQuerySchema }), walletController.listTransactions);

// Order matters: validate the body first, then fingerprint it for idempotency.
router.post('/deposits', validate({ body: amountBodySchema }), requireIdempotencyKey, walletController.deposit);
router.post('/withdrawals', validate({ body: amountBodySchema }), requireIdempotencyKey, walletController.withdraw);

export default router;