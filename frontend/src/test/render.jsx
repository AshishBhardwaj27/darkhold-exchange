import { render } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { vi } from 'vitest';
import { ToastProvider } from '../context/ToastContext.jsx';
import { AuthContext } from '../context/AuthContext.jsx';

/** Renders a component with a router, toasts and a controllable fake auth state. */
export function renderWithProviders(ui, { auth = {}, route = '/' } = {}) {
  const authValue = {
    status: 'anonymous',
    user: null,
    isAdmin: false,
    login: vi.fn(),
    register: vi.fn(),
    logout: vi.fn(),
    ...auth,
  };
  const result = render(
    <MemoryRouter initialEntries={[route]}>
      <ToastProvider>
        <AuthContext.Provider value={authValue}>{ui}</AuthContext.Provider>
      </ToastProvider>
    </MemoryRouter>
  );
  return { ...result, auth: authValue };
}