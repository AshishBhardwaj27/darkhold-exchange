import { Router } from 'express';
import { authenticate } from '../../middleware/auth.js';
import { validate } from '../../middleware/validate.js';
import { idParamsSchema } from '../../utils/zodHelpers.js';
import { listInstrumentsQuerySchema, listUnitsQuerySchema } from './assets.validator.js';
import * as controller from './assets.controller.js';

// Mounted at the API root, so authentication is applied per route, not globally.
const router = Router();

// Public: browsing the catalog needs no login.
router.get('/categories', controller.listCategories);
router.get('/instruments', validate({ query: listInstrumentsQuerySchema }), controller.listInstruments);
router.get('/instruments/:id', validate({ params: idParamsSchema }), controller.getInstrument);

// Private: what I own.
router.get('/portfolio', authenticate, controller.getPortfolio);
router.get(
  '/portfolio/units',
  authenticate,
  validate({ query: listUnitsQuerySchema }),
  controller.listMyUnits
);

export default router;