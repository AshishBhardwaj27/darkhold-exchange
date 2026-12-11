import { Router } from 'express';
import authRoutes from '../modules/auth/auth.routes.js';
import usersRoutes from '../modules/users/users.routes.js';
import walletRoutes from '../modules/wallet/wallet.routes.js';
import assetsRoutes from '../modules/assets/assets.routes.js';
import adminRoutes from '../modules/admin/admin.routes.js';
import analyticsRoutes from '../modules/analytics/analytics.routes.js';

export const apiRouter = Router();

apiRouter.use('/auth', authRoutes);
apiRouter.use('/users', usersRoutes);
apiRouter.use('/wallet', walletRoutes);
apiRouter.use('/admin', adminRoutes);
apiRouter.use('/analytics', analyticsRoutes);
apiRouter.use('/', assetsRoutes); // /categories, /instruments, /portfolio