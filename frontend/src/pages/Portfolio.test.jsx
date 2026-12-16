import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import Portfolio from './Portfolio.jsx';
import { getPortfolio, listMyUnits } from '../api/portfolio.js';
import { renderWithProviders } from '../test/render.jsx';

vi.mock('../api/portfolio.js');

const portfolio = {
  holdings: [
    {
      instrument: { id: 'i1', code: 'ARENA', name: 'Arena Cup Final', status: 'ACTIVE', faceValuePaise: 200_000, maxResalePricePaise: 240_000 },
      ownedUnits: 3, listedUnits: 2, totalUnits: 5, faceValueTotalPaise: 1_000_000,
    },
  ],
  totals: { totalUnits: 5, faceValueTotalPaise: 1_000_000 },
};
const unit = { id: 'u1', serialNumber: 'ARENA-000001', status: 'OWNED', instrument: { id: 'i1', code: 'ARENA', name: 'Arena Cup Final' }, isSeed: true };

beforeEach(() => {
  vi.resetAllMocks();
  listMyUnits.mockResolvedValue({ items: [unit], nextCursor: null });
});

describe('Portfolio page', () => {
  it('shows totals, holdings with a link to trade, and individual tickets', async () => {
    getPortfolio.mockResolvedValue(portfolio);
    renderWithProviders(<Portfolio />);

    expect((await screen.findAllByText('Arena Cup Final')).length).toBeGreaterThan(0); // table, dropdown and ticket list
    expect(screen.getAllByText('₹10,000.00')).toHaveLength(2); // the total and the holding
    expect(screen.getByText('₹2,400.00')).toBeInTheDocument(); // max resale
    expect(screen.getByRole('link', { name: 'Trade' })).toHaveAttribute('href', '/markets/i1');
    expect(await screen.findByText('ARENA-000001')).toBeInTheDocument();
    expect(screen.getByText('Yours')).toBeInTheDocument();
  });

  it('explains an empty portfolio', async () => {
    getPortfolio.mockResolvedValue({ holdings: [], totals: { totalUnits: 0, faceValueTotalPaise: 0 } });
    renderWithProviders(<Portfolio />);
    expect(await screen.findByText('You do not own any tickets yet')).toBeInTheDocument();
  });

  it('filters the ticket list by status', async () => {
    const user = userEvent.setup();
    getPortfolio.mockResolvedValue(portfolio);
    renderWithProviders(<Portfolio />);
    await screen.findByText('ARENA-000001');

    await user.selectOptions(screen.getByLabelText('Ticket status'), 'LOCKED_ORDER');
    await waitFor(() => expect(listMyUnits).toHaveBeenCalledWith(expect.objectContaining({ status: 'LOCKED_ORDER' })));
  });
});