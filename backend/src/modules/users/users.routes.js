import { Router } from 'express';
import { authenticate } from '../../middleware/auth.js';
import { validate } from '../../middleware/validate.js';
import { updateProfileBodySchema } from './users.validator.js';
import * as usersController from './users.controller.js';

const router = Router();

router.get('/me', authenticate, usersController.getMe);
router.patch(
  '/me',
  authenticate,
  validate({ body: updateProfileBodySchema }),
  usersController.updateMe
);

export default router;