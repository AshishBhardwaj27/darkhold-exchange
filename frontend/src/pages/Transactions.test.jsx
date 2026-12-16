import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import Transactions from './Transactions.jsx';
import { listTransactions } from '../api/wallet.js';
import { listMyTrades } from '../api/trades.js';
import { renderWithProviders } from '../test/render.jsx';

vi.mock('../api/wallet.js');
vi.mock('../api/trades.js');

const entry = (over) => ({ id: 'e1', transactionId: 't1', type: 'DEPOSIT', bucket: 'AVAILABLE', direction: 'CREDIT', amountPaise: 500_000, deltaPaise: 500_000, createdAt: '2026-12-14T10:00:00Z', ...over });

beforeEach(() => vi.resetAllMocks());

describe('Transactions page', () => {
  it('describes each ledger entry in plain words, with signed amounts', async () => {
    listTransactions.mockResolvedValue({
      items: [
        entry({ id: 'e1' }),
        entry({ id: 'e2', type: 'RESERVE', deltaPaise: -230_000 }),
        entry({ id: 'e3', type: 'RESERVE', bucket: 'LOCKED', deltaPaise: 230_000 }),
      ],
      nextCursor: null,
    });
    renderWithProviders(<Transactions />);

    expect(await screen.findByText('Deposit')).toBeInTheDocument();
    expect(screen.getByText('+₹5,000.00')).toBeInTheDocument();
    expect(screen.getByText('-₹2,300.00')).toBeInTheDocument();
    expect(screen.getAllByText('Reserved for an order')).toHaveLength(2);
    expect(screen.getByText('Locked for orders')).toBeInTheDocument();
  });

  it('shows an empty state', async () => {
    listTransactions.mockResolvedValue({ items: [], nextCursor: null });
    renderWithProviders(<Transactions />);
    expect(await screen.findByText('No wallet activity yet')).toBeInTheDocument();
  });

  it('the Trades tab shows what you bought and sold, and from which side', async () => {
    const user = userEvent.setup();
    listTransactions.mockResolvedValue({ items: [], nextCursor: null });
    listMyTrades.mockResolvedValue({
      items: [
        { id: 'x1', instrument: { code: 'ARENA' }, side: 'BUY', role: 'TAKER', quantity: 2, pricePaise: 230_000, totalPaise: 460_000, source: 'REAL', executedAt: '2026-12-14T10:00:00Z' },
        { id: 'x2', instrument: { code: 'ARENA' }, side: 'SELL', role: 'MAKER', quantity: 1, pricePaise: 235_000, totalPaise: 235_000, source: 'REAL', executedAt: '2026-12-14T11:00:00Z' },
      ],
      nextCursor: null,
    });
    renderWithProviders(<Transactions />);

    await user.click(await screen.findByRole('button', { name: 'Trades' }));
    expect(await screen.findByText('Bought')).toBeInTheDocument();
    expect(screen.getByText('Sold')).toBeInTheDocument();
    expect(screen.getByText('Taker')).toBeInTheDocument();
    expect(screen.getByText('₹4,600.00')).toBeInTheDocument();
  });
});