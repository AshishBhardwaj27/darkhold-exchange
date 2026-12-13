import { describe, it, expect, vi } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import Login from './Login.jsx';
import { ApiError } from '../api/errors.js';
import { renderWithProviders } from '../test/render.jsx';

describe('Login page', () => {
  it('checks the form before calling the server', async () => {
    const user = userEvent.setup();
    const { auth } = renderWithProviders(<Login />);

    await user.click(screen.getByRole('button', { name: 'Sign in' }));

    expect(screen.getByText('Email is required')).toBeInTheDocument();
    expect(screen.getByText('Password is required')).toBeInTheDocument();
    expect(auth.login).not.toHaveBeenCalled();
  });

  it('signs in with the trimmed email', async () => {
    const user = userEvent.setup();
    const { auth } = renderWithProviders(<Login />);
    auth.login.mockResolvedValue();

    await user.type(screen.getByLabelText('Email'), '  alice@example.com ');
    await user.type(screen.getByLabelText('Password'), 'Passw0rd!x');
    await user.click(screen.getByRole('button', { name: 'Sign in' }));

    await waitFor(() => expect(auth.login).toHaveBeenCalledWith({ email: 'alice@example.com', password: 'Passw0rd!x' }));
  });

  it('shows what the server said when sign-in fails', async () => {
    const user = userEvent.setup();
    const { auth } = renderWithProviders(<Login />);
    auth.login.mockRejectedValue(new ApiError({ status: 401, code: 'INVALID_CREDENTIALS', message: 'Invalid email or password' }));

    await user.type(screen.getByLabelText('Email'), 'alice@example.com');
    await user.type(screen.getByLabelText('Password'), 'wrong-password1');
    await user.click(screen.getByRole('button', { name: 'Sign in' }));

    expect(await screen.findByText('Invalid email or password')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Sign in' })).toBeEnabled(); // can try again
  });

  it('disables the button while signing in', async () => {
    const user = userEvent.setup();
    const { auth } = renderWithProviders(<Login />);
    auth.login.mockReturnValue(new Promise(() => {})); // never finishes

    await user.type(screen.getByLabelText('Email'), 'alice@example.com');
    await user.type(screen.getByLabelText('Password'), 'Passw0rd!x');
    await user.click(screen.getByRole('button', { name: 'Sign in' }));

    expect(await screen.findByRole('button', { name: /Signing in/ })).toBeDisabled();
  });

  it('can show and hide the password', async () => {
    const user = userEvent.setup();
    renderWithProviders(<Login />);
    const password = screen.getByLabelText('Password');
    expect(password).toHaveAttribute('type', 'password');

    await user.click(screen.getByRole('button', { name: 'Show password' }));
    expect(password).toHaveAttribute('type', 'text');
  });
});