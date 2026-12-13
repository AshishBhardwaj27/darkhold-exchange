import { Router } from 'express';
import { authenticate } from '../../middleware/auth.js';
import { validate } from '../../middleware/validate.js';
import { listMyTradesQuerySchema } from './orders.history.validator.js';
import * as historyController from './orders.history.controller.js';

const router = Router();

router.use(authenticate);
router.get('/mine', validate({ query: listMyTradesQuerySchema }), historyController.listMyTrades);

export default router;