import { Router } from 'express';
import { authRateLimiter } from '../../middleware/rateLimiter.js';
import { validate } from '../../middleware/validate.js';
import { authenticate } from '../../middleware/auth.js';
import { registerBodySchema, loginBodySchema } from './auth.validator.js';
import * as authController from './auth.controller.js';

const router = Router();

router.post('/register', authRateLimiter, validate({ body: registerBodySchema }), authController.register);
router.post('/login', authRateLimiter, validate({ body: loginBodySchema }), authController.login);
router.post('/logout', authenticate, authController.logout);
router.get('/me', authenticate, authController.me);

export default router;