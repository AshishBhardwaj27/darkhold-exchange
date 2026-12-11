import { Router } from 'express';
import { authenticate } from '../../middleware/auth.js';
import { authorize } from '../../middleware/authorize.js';
import { validate } from '../../middleware/validate.js';
import { ROLE } from '../users/user.constants.js';
import { rejectionsQuerySchema } from './analytics.validator.js';
import * as controller from './analytics.controller.js';

const router = Router();

router.use(authenticate, authorize(ROLE.ADMIN));
router.get('/rejections', validate({ query: rejectionsQuerySchema }), controller.rejections);
// GET /analytics/volume arrives with market data (Milestone 7).

export default router;