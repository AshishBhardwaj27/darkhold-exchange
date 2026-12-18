import { Routes, Route } from 'react-router-dom';
import PublicLayout from './components/layout/PublicLayout.jsx';
import AppLayout from './components/layout/AppLayout.jsx';
import ProtectedRoute from './routes/ProtectedRoute.jsx';
import AdminRoute from './routes/AdminRoute.jsx';
import GuestRoute from './routes/GuestRoute.jsx';
import Landing from './pages/Landing.jsx';
import Login from './pages/Login.jsx';
import Register from './pages/Register.jsx';
import Dashboard from './pages/Dashboard.jsx';
import Marketplace from './pages/Marketplace.jsx';
import MarketPage from './pages/MarketPage.jsx';
import Auctions from './pages/Auctions.jsx';
import Portfolio from './pages/Portfolio.jsx';
import Wallet from './pages/Wallet.jsx';
import OrdersPage from './pages/OrdersPage.jsx';
import Transactions from './pages/Transactions.jsx';
import AdminLayout from './pages/admin/AdminLayout.jsx';
import AdminOverview from './pages/admin/AdminOverview.jsx';
import AdminMarkets from './pages/admin/AdminMarkets.jsx';
import AdminUsers from './pages/admin/AdminUsers.jsx';
import AdminActivity from './pages/admin/AdminActivity.jsx';
import NotFound from './pages/NotFound.jsx';

export default function App() {
  return (
    <Routes>
      {/* Pages anyone can see */}
      <Route element={<PublicLayout />}>
        <Route path="/" element={<Landing />} />
        <Route element={<GuestRoute />}>
          <Route path="/login" element={<Login />} />
          <Route path="/register" element={<Register />} />
        </Route>
        <Route path="*" element={<NotFound />} />
      </Route>

      {/* Pages that need a login */}
      <Route element={<ProtectedRoute />}>
        <Route element={<AppLayout />}>
          <Route path="/dashboard" element={<Dashboard />} />
          <Route path="/marketplace" element={<Marketplace />} />
          <Route path="/auctions" element={<Auctions />} />
          <Route path="/markets/:id" element={<MarketPage />} />
          <Route path="/portfolio" element={<Portfolio />} />
          <Route path="/wallet" element={<Wallet />} />
          <Route path="/orders" element={<OrdersPage />} />
          <Route path="/transactions" element={<Transactions />} />

          {/* Administrators only */}
          <Route element={<AdminRoute />}>
            <Route path="/admin" element={<AdminLayout />}>
              <Route index element={<AdminOverview />} />
              <Route path="markets" element={<AdminMarkets />} />
              <Route path="users" element={<AdminUsers />} />
              <Route path="activity" element={<AdminActivity />} />
            </Route>
          </Route>
        </Route>
      </Route>
    </Routes>
  );
}