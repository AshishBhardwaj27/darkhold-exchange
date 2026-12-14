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
      <header className="sticky top-0 z-40 border-b border-line bg-canvas/80 backdrop-blur">
        <div className="mx-auto flex h-14 max-w-7xl items-center justify-between gap-4 px-4">
          <div className="flex items-center gap-6">
            <Logo to="/dashboard" />
            <nav className="flex items-center gap-1">
              {NAV_ITEMS.filter((item) => !item.adminOnly || isAdmin).map((item) => (
                <NavLink
                  key={item.to}
                  to={item.to}
                  className={({ isActive }) =>
                    `rounded-md px-3 py-1.5 text-sm ${isActive ? 'bg-raised text-ink' : 'text-muted hover:text-ink'}`
                  }
                >
                  {item.label}
                </NavLink>
              ))}
            </nav>
          </div>
          <div className="flex items-center gap-3">
            <ConnectionBadge />
            <span className="hidden text-sm text-muted sm:inline">{user?.username}</span>
            {isAdmin && <Badge tone="accent">Admin</Badge>}
            <Button variant="secondary" onClick={onLogout}>Sign out</Button>
          </div>
        </div>
      </header>

      <main className="mx-auto w-full max-w-7xl flex-1 px-4 py-8">
        <Outlet />
      </main>
    </div>
  );
}