import { Router } from 'express';
import { authenticate } from '../../middleware/auth.js';
import { authorize } from '../../middleware/authorize.js';
import { validate } from '../../middleware/validate.js';
import { requireIdempotencyKey } from '../../middleware/idempotency.js';
import { idParamsSchema } from '../../utils/zodHelpers.js';
import { ROLE } from '../users/user.constants.js';
import {
  createCategoryBodySchema,
  updateCategoryBodySchema,
  createInstrumentBodySchema,
  updateInstrumentBodySchema,
  grantUnitsBodySchema,
} from '../assets/assets.validator.js';
import {
  listUsersQuerySchema,
  setUserStatusBodySchema,
  listAuditQuerySchema,
  listRejectedQuerySchema,
} from './admin.validator.js';
import * as controller from './admin.controller.js';
import { cancelAuction, auctionInvariants } from '../auctions/auctions.admin.js';


const router = Router();

// Everything below needs a logged-in ADMIN. Authorization runs BEFORE validation,
// so non-admins learn nothing about the request shapes.
router.use(authenticate, authorize(ROLE.ADMIN));

router.post('/categories', validate({ body: createCategoryBodySchema }), controller.createCategory);
router.patch(
  '/categories/:id',
  validate({ params: idParamsSchema, body: updateCategoryBodySchema }),
  controller.updateCategory
);

router.post('/instruments', validate({ body: createInstrumentBodySchema }), controller.createInstrument);
router.patch(
  '/instruments/:id',
  validate({ params: idParamsSchema, body: updateInstrumentBodySchema }),
  controller.updateInstrument
);
router.post(
  '/instruments/:id/grant-units',
  validate({ params: idParamsSchema, body: grantUnitsBodySchema }),
  requireIdempotencyKey,
  controller.grantUnits
);

router.post('/markets/:id/halt', validate({ params: idParamsSchema }), controller.haltMarket);
router.post('/markets/:id/resume', validate({ params: idParamsSchema }), controller.resumeMarket);
router.get('/markets/:id/invariants', validate({ params: idParamsSchema }), controller.marketInvariants);
router.post('/markets/:id/rebuild', validate({ params: idParamsSchema }), controller.rebuildMarket);

router.get('/users', validate({ query: listUsersQuerySchema }), controller.listUsers);
router.patch(
  '/users/:id/status',
  validate({ params: idParamsSchema, body: setUserStatusBodySchema }),
  controller.setUserStatus
);

router.get('/audit-logs', validate({ query: listAuditQuerySchema }), controller.listAuditLogs);
router.get('/ledger/integrity', controller.ledgerIntegrity);
router.get('/rejected-orders', validate({ query: listRejectedQuerySchema }), controller.listRejectedOrders);

router.post('/auctions/:id/cancel', validate({ params: idParamsSchema }), cancelAuction);
router.get('/auctions/invariants', auctionInvariants);

export default router;