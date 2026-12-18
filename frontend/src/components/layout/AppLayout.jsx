import { NavLink, Outlet } from 'react-router-dom';
import Logo from './Logo.jsx';
import { Button } from '../ui/Button.jsx';
import { Badge } from '../ui/Badge.jsx';
import ConnectionBadge from '../ui/ConnectionBadge.jsx';
import { useAuth } from '../../context/AuthContext.jsx';
import { useToast } from '../../context/ToastContext.jsx';

// Each milestone adds its pages here.
const NAV_ITEMS = [
  { to: '/dashboard', label: 'Dashboard' },
  { to: '/marketplace', label: 'Marketplace' },
  { to: '/auctions', label: 'Auctions' },
  { to: '/portfolio', label: 'Portfolio' },
  { to: '/wallet', label: 'Wallet' },
  { to: '/orders', label: 'Orders' },
  { to: '/transactions', label: 'Transactions' },
  { to: '/admin', label: 'Admin', adminOnly: true },
];

export default function AppLayout() {
  const { user, isAdmin, logout } = useAuth();
  const toast = useToast();

  async function onLogout() {
    await logout();
    toast.info('You have signed out.');
  }

  return (
    <div className="flex min-h-screen flex-col">
      <header className="sticky top-0 z-40 border-b border-line bg-canvas/90 backdrop-blur">
        <div className="mx-auto flex h-14 max-w-7xl items-center justify-between gap-4 px-4">
          <Logo to="/dashboard" />
          <div className="flex items-center gap-3">
            <ConnectionBadge />
            <span className="hidden text-sm text-muted sm:inline">{user?.username}</span>
            {isAdmin && <Badge tone="accent">Admin</Badge>}
            <Button variant="secondary" onClick={onLogout}>Sign out</Button>
          </div>
        </div>
        <nav aria-label="Main" className="mx-auto flex max-w-7xl gap-1 overflow-x-auto px-3 pb-2">
          {NAV_ITEMS.filter((item) => !item.adminOnly || isAdmin).map((item) => (
            <NavLink
              key={item.to}
              to={item.to}
              className={({ isActive }) =>
                `whitespace-nowrap rounded-md px-3 py-1.5 text-sm ${isActive ? 'bg-raised text-ink' : 'text-muted hover:text-ink'}`
              }
            >
              {item.label}
            </NavLink>
          ))}
        </nav>
      </header>

      <main className="mx-auto w-full max-w-7xl flex-1 px-4 py-8">
        <Outlet />
      </main>
    </div>
  );
}