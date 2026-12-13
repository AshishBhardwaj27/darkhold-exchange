import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, fireEvent } from '@testing-library/react';
import { AuthProvider, useAuth } from './AuthContext.jsx';
import { ToastProvider } from './ToastContext.jsx';
import { tokenStore } from '../utils/tokenStore.js';
import * as authApi from '../api/auth.js';

vi.mock('../api/auth.js');

const alice = { id: '1', fullName: 'Alice Doe', role: 'USER' };

function Probe() {
  const { status, user, login, logout } = useAuth();
  return (
    <div>
      <p data-testid="status">{status}</p>
      <p data-testid="name">{user?.fullName ?? 'nobody'}</p>
      <button onClick={() => login({ email: 'a@b.co', password: 'x' })}>login</button>
      <button onClick={() => logout()}>logout</button>
    </div>
  );
}

const setup = () =>
  render(
    <ToastProvider>
      <AuthProvider>
        <Probe />
      </AuthProvider>
    </ToastProvider>
  );

beforeEach(() => {
  vi.resetAllMocks();
  tokenStore.clear();
});

describe('AuthProvider', () => {
  it('starts anonymous without asking the server when there is no saved token', () => {
    setup();
    expect(screen.getByTestId('status')).toHaveTextContent('anonymous');
    expect(authApi.me).not.toHaveBeenCalled();
  });

  it('restores a saved session', async () => {
    tokenStore.set('saved-token');
    authApi.me.mockResolvedValue({ user: alice });
    setup();

    expect(screen.getByTestId('status')).toHaveTextContent('loading');
    await waitFor(() => expect(screen.getByTestId('status')).toHaveTextContent('authenticated'));
    expect(screen.getByTestId('name')).toHaveTextContent('Alice Doe');
  });

  it('drops a saved token the server no longer accepts', async () => {
    tokenStore.set('stale-token');
    authApi.me.mockRejectedValue(new Error('401'));
    setup();

    await waitFor(() => expect(screen.getByTestId('status')).toHaveTextContent('anonymous'));
    expect(tokenStore.get()).toBeNull();
  });

  it('login stores the token and signs in', async () => {
    authApi.login.mockResolvedValue({ token: 'new-token', user: alice });
    setup();

    fireEvent.click(screen.getByText('login'));
    await waitFor(() => expect(screen.getByTestId('status')).toHaveTextContent('authenticated'));
    expect(tokenStore.get()).toBe('new-token');
  });

  it('logout tells the server, clears the token and signs out', async () => {
    authApi.login.mockResolvedValue({ token: 'new-token', user: alice });
    authApi.logout.mockResolvedValue();
    setup();

    fireEvent.click(screen.getByText('login'));
    await waitFor(() => expect(screen.getByTestId('status')).toHaveTextContent('authenticated'));
    fireEvent.click(screen.getByText('logout'));

    await waitFor(() => expect(screen.getByTestId('status')).toHaveTextContent('anonymous'));
    expect(authApi.logout).toHaveBeenCalledTimes(1);
    expect(tokenStore.get()).toBeNull();
  });
});