import { Router } from 'express';
import authRoutes from '../modules/auth/auth.routes.js';
import usersRoutes from '../modules/users/users.routes.js';
import walletRoutes from '../modules/wallet/wallet.routes.js';
import assetsRoutes from '../modules/assets/assets.routes.js';
import adminRoutes from '../modules/admin/admin.routes.js';
import analyticsRoutes from '../modules/analytics/analytics.routes.js';
import ordersRoutes from '../modules/orders/orders.routes.js';
import tradesRoutes from '../modules/orders/trades.routes.js';
import marketDataRoutes from '../modules/market-data/marketData.routes.js';
import auctionsRoutes from '../modules/auctions/auctions.routes.js';
export const apiRouter = Router();

apiRouter.use('/auth', authRoutes);
apiRouter.use('/users', usersRoutes);
apiRouter.use('/wallet', walletRoutes);
apiRouter.use('/admin', adminRoutes);
apiRouter.use('/analytics', analyticsRoutes);
apiRouter.use('/orders', ordersRoutes);
apiRouter.use('/trades', tradesRoutes);
apiRouter.use('/markets', marketDataRoutes);
apiRouter.use('/auctions', auctionsRoutes);
apiRouter.use('/', assetsRoutes); // /categories, /instruments, /portfolio (keep last)