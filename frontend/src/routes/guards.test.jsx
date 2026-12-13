import { describe, it, expect } from 'vitest';
import { screen } from '@testing-library/react';
import { Routes, Route } from 'react-router-dom';
import ProtectedRoute from './ProtectedRoute.jsx';
import AdminRoute from './AdminRoute.jsx';
import GuestRoute from './GuestRoute.jsx';
import { renderWithProviders } from '../test/render.jsx';

function TestApp() {
  return (
    <Routes>
      <Route path="/login" element={<p>login page</p>} />
      <Route element={<ProtectedRoute />}>
        <Route path="/dashboard" element={<p>secret dashboard</p>} />
        <Route element={<AdminRoute />}>
          <Route path="/admin" element={<p>admin area</p>} />
        </Route>
      </Route>
      <Route element={<GuestRoute />}>
        <Route path="/guest" element={<p>guest page</p>} />
      </Route>
    </Routes>
  );
}

const asUser = { status: 'authenticated', user: { role: 'USER' }, isAdmin: false };
const asAdmin = { status: 'authenticated', user: { role: 'ADMIN' }, isAdmin: true };

describe('route guards', () => {
  it('sends anonymous visitors from a protected page to the login page', () => {
    renderWithProviders(<TestApp />, { route: '/dashboard' });
    expect(screen.getByText('login page')).toBeInTheDocument();
    expect(screen.queryByText('secret dashboard')).not.toBeInTheDocument();
  });

  it('shows a spinner, not the page, while the saved session is being checked', () => {
    renderWithProviders(<TestApp />, { route: '/dashboard', auth: { status: 'loading' } });
    expect(screen.getByRole('status')).toBeInTheDocument();
    expect(screen.queryByText('secret dashboard')).not.toBeInTheDocument();
    expect(screen.queryByText('login page')).not.toBeInTheDocument();
  });

  it('lets signed-in users in', () => {
    renderWithProviders(<TestApp />, { route: '/dashboard', auth: asUser });
    expect(screen.getByText('secret dashboard')).toBeInTheDocument();
  });

  it('keeps ordinary users out of the admin area, and lets admins in', () => {
    const { unmount } = renderWithProviders(<TestApp />, { route: '/admin', auth: asUser });
    expect(screen.getByText('You do not have access to this page')).toBeInTheDocument();
    expect(screen.queryByText('admin area')).not.toBeInTheDocument();
    unmount();

    renderWithProviders(<TestApp />, { route: '/admin', auth: asAdmin });
    expect(screen.getByText('admin area')).toBeInTheDocument();
  });

  it('sends signed-in users away from guest-only pages, and shows them to everyone else', () => {
    const { unmount } = renderWithProviders(<TestApp />, { route: '/guest', auth: asUser });
    expect(screen.getByText('secret dashboard')).toBeInTheDocument();
    unmount();

    renderWithProviders(<TestApp />, { route: '/guest' });
    expect(screen.getByText('guest page')).toBeInTheDocument();
  });
});