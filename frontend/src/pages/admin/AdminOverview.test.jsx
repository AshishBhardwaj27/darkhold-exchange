import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import AdminOverview from './AdminOverview.jsx';
import { getLedgerIntegrity, getVolume, getRejectionStats } from '../../api/admin.js';
import { renderWithProviders } from '../../test/render.jsx';

vi.mock('../../api/admin.js');

const stats = { ledgerTransactions: 12, wallets: 4, totalDebitsPaise: 5_000_000, totalCreditsPaise: 5_000_000, userBalancesPaise: 4_000_000 };

beforeEach(() => {
  vi.resetAllMocks();
  getVolume.mockResolvedValue({
    totals: { trades: 2, units: 3, valuePaise: 620_000 },
    byInstrument: [{ instrumentId: 'i1', code: 'ARENA', name: 'Arena Cup Final', trades: 2, units: 3, valuePaise: 620_000 }],
  });
  getRejectionStats.mockResolvedValue({ total: 3, byReason: [{ reasonCode: 'PRICE_ABOVE_COLLAR', count: 3 }] });
});

describe('Admin overview', () => {
  it('shows volume and rejected-order statistics', async () => {
    renderWithProviders(<AdminOverview />);

    expect(await screen.findByText('Arena Cup Final')).toBeInTheDocument();
    expect(screen.getAllByText('₹6,200.00').length).toBeGreaterThan(0);
    expect(await screen.findByText('PRICE_ABOVE_COLLAR')).toBeInTheDocument();
  });

  it('runs the ledger check on demand and reports success', async () => {
    const user = userEvent.setup();
    getLedgerIntegrity.mockResolvedValue({ ok: true, problems: [], stats });
    renderWithProviders(<AdminOverview />);

    expect(getLedgerIntegrity).not.toHaveBeenCalled(); // it scans the whole ledger, so only when asked
    await user.click(screen.getByRole('button', { name: 'Run ledger check' }));

    expect(await screen.findByText('All checks passed')).toBeInTheDocument();
    expect(screen.getByText('12')).toBeInTheDocument();
  });

  it('lists the problems when the check fails', async () => {
    const user = userEvent.setup();
    getLedgerIntegrity.mockResolvedValue({ ok: false, problems: ['wallet abc: available 105 != ledger 100'], stats });
    renderWithProviders(<AdminOverview />);

    await user.click(screen.getByRole('button', { name: 'Run ledger check' }));
    expect(await screen.findByText('Problems found')).toBeInTheDocument();
    expect(screen.getByText('wallet abc: available 105 != ledger 100')).toBeInTheDocument();
  });
});