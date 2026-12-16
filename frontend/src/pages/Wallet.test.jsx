import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import Wallet from './Wallet.jsx';
import { getWallet, listTransactions, deposit, withdraw } from '../api/wallet.js';
import { ApiError } from '../api/errors.js';
import { renderWithProviders } from '../test/render.jsx';

vi.mock('../api/wallet.js');

const wallet = { availablePaise: 1_000_000, lockedPaise: 200_000, totalPaise: 1_200_000 };

beforeEach(() => {
  vi.resetAllMocks();
  getWallet.mockResolvedValue(wallet);
  listTransactions.mockResolvedValue({ items: [], nextCursor: null });
});

describe('Wallet page', () => {
  it('shows the three balances and the activity state', async () => {
    renderWithProviders(<Wallet />);
    expect(await screen.findByText('₹10,000.00')).toBeInTheDocument();
    expect(screen.getByText('₹2,000.00')).toBeInTheDocument();
    expect(screen.getByText('₹12,000.00')).toBeInTheDocument();
    expect(await screen.findByText(/No activity yet/)).toBeInTheDocument();
  });

  it('deposits after a confirmation, then refreshes the balances', async () => {
    const user = userEvent.setup();
    deposit.mockResolvedValue({ wallet, transaction: { amountPaise: 500_000 } });
    renderWithProviders(<Wallet />);
    await screen.findByText('₹10,000.00');

    await user.type(screen.getByLabelText('Deposit amount (₹)'), '5000');
    await user.click(screen.getByRole('button', { name: 'Review deposit' }));
    const dialog = screen.getByRole('dialog');
    expect(within(dialog).getByText('₹5,000.00')).toBeInTheDocument();
    expect(deposit).not.toHaveBeenCalled(); // not before the confirmation

    await user.click(within(dialog).getByRole('button', { name: 'Confirm deposit' }));
    await waitFor(() => expect(deposit).toHaveBeenCalledWith(500_000, expect.any(String)));
    expect(await screen.findByText('Added ₹5,000.00 to your wallet')).toBeInTheDocument();
    await waitFor(() => expect(getWallet).toHaveBeenCalledTimes(2));
  });

  it('checks the amount before asking for confirmation', async () => {
    const user = userEvent.setup();
    renderWithProviders(<Wallet />);
    await screen.findByText('₹10,000.00');

    await user.type(screen.getByLabelText('Deposit amount (₹)'), '0.50');
    await user.click(screen.getByRole('button', { name: 'Review deposit' }));
    expect(screen.getByText('The minimum is ₹1.00')).toBeInTheDocument();

    await user.type(screen.getByLabelText('Withdraw amount (₹)'), '20000');
    await user.click(screen.getByRole('button', { name: 'Review withdrawal' }));
    expect(screen.getByText('You only have ₹10,000.00 available to withdraw')).toBeInTheDocument();

    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(deposit).not.toHaveBeenCalled();
    expect(withdraw).not.toHaveBeenCalled();
  });

  it('a quick-amount button fills the box', async () => {
    const user = userEvent.setup();
    renderWithProviders(<Wallet />);
    await screen.findByText('₹10,000.00');

    await user.click(screen.getByRole('button', { name: '₹5,000' }));
    expect(screen.getByLabelText('Deposit amount (₹)')).toHaveValue('5000');
  });

  it('retries a deposit after a network error with the same key, so it cannot happen twice', async () => {
    const user = userEvent.setup();
    deposit
      .mockRejectedValueOnce(new ApiError({ code: 'NETWORK_ERROR', message: 'Cannot reach the server.' }))
      .mockResolvedValueOnce({ wallet, transaction: { amountPaise: 100_000 } });
    renderWithProviders(<Wallet />);
    await screen.findByText('₹10,000.00');

    await user.type(screen.getByLabelText('Deposit amount (₹)'), '1000');
    await user.click(screen.getByRole('button', { name: 'Review deposit' }));
    const dialog = screen.getByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: 'Confirm deposit' }));
    expect(await within(dialog).findByText(/safe to try again/)).toBeInTheDocument();

    await user.click(within(dialog).getByRole('button', { name: 'Confirm deposit' }));
    await waitFor(() => expect(deposit).toHaveBeenCalledTimes(2));
    expect(deposit.mock.calls[1][1]).toBe(deposit.mock.calls[0][1]);
  });

  it('shows the server\'s message when a withdrawal is refused', async () => {
    const user = userEvent.setup();
    withdraw.mockRejectedValue(new ApiError({ status: 422, code: 'INSUFFICIENT_FUNDS', message: 'Insufficient funds' }));
    renderWithProviders(<Wallet />);
    await screen.findByText('₹10,000.00');

    await user.type(screen.getByLabelText('Withdraw amount (₹)'), '100');
    await user.click(screen.getByRole('button', { name: 'Review withdrawal' }));
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Confirm withdrawal' }));

    expect(await screen.findByText('Insufficient funds')).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });
});