import { describe, it, expect } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import Register from './Register.jsx';
import { ApiError } from '../api/errors.js';
import { renderWithProviders } from '../test/render.jsx';

async function fillValidForm(user) {
  await user.type(screen.getByLabelText('Full name'), '  Alice Doe ');
  await user.type(screen.getByLabelText('Username'), 'Alice_1');
  await user.type(screen.getByLabelText('Email'), 'alice@example.com');
  await user.type(screen.getByLabelText('Password'), 'Passw0rd!x');
}

describe('Register page', () => {
  it('shows every problem at once when the form is empty', async () => {
    const user = userEvent.setup();
    const { auth } = renderWithProviders(<Register />);

    await user.click(screen.getByRole('button', { name: 'Create account' }));

    expect(screen.getByText('Full name is required')).toBeInTheDocument();
    expect(screen.getByText('Username is required')).toBeInTheDocument();
    expect(screen.getByText('Email is required')).toBeInTheDocument();
    expect(screen.getByText('Password is required')).toBeInTheDocument();
    expect(auth.register).not.toHaveBeenCalled();
  });

  it('updates the password checklist as you type', async () => {
    const user = userEvent.setup();
    renderWithProviders(<Register />);
    const hasNumber = () => screen.getByText(/Contains a number/).closest('li');

    expect(hasNumber()).toHaveAttribute('data-ok', 'false');
    await user.type(screen.getByLabelText('Password'), 'abcdefg1');
    expect(hasNumber()).toHaveAttribute('data-ok', 'true');
  });

  it('sends only the four fields it should, cleaned up, and never a role', async () => {
    const user = userEvent.setup();
    const { auth } = renderWithProviders(<Register />);
    auth.register.mockResolvedValue();

    await fillValidForm(user);
    await user.click(screen.getByRole('button', { name: 'Create account' }));

    await waitFor(() => expect(auth.register).toHaveBeenCalledTimes(1));
    const payload = auth.register.mock.calls[0][0];
    expect(payload).toEqual({ fullName: 'Alice Doe', username: 'alice_1', email: 'alice@example.com', password: 'Passw0rd!x' });
    expect(payload).not.toHaveProperty('role');
  });

  it('puts a "taken" error from the server under the right field', async () => {
    const user = userEvent.setup();
    const { auth } = renderWithProviders(<Register />);
    auth.register.mockRejectedValue(
      new ApiError({ status: 409, code: 'EMAIL_TAKEN', message: 'An account with this email already exists' })
    );

    await fillValidForm(user);
    await user.click(screen.getByRole('button', { name: 'Create account' }));

    expect(await screen.findByText('An account with this email already exists')).toBeInTheDocument();
    expect(screen.getByLabelText('Email')).toHaveAttribute('aria-invalid', 'true');
    expect(screen.getByLabelText('Username')).toHaveAttribute('aria-invalid', 'false');
  });

  it('shows other server failures in a banner', async () => {
    const user = userEvent.setup();
    const { auth } = renderWithProviders(<Register />);
    auth.register.mockRejectedValue(new ApiError({ code: 'NETWORK_ERROR', message: 'Cannot reach the server. Check your connection and try again.' }));

    await fillValidForm(user);
    await user.click(screen.getByRole('button', { name: 'Create account' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('Cannot reach the server');
  });
});