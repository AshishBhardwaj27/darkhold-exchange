import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import CreateAuctionForm from './CreateAuctionForm.jsx';
import { getPortfolio } from '../../api/portfolio.js';
import { getInstrument } from '../../api/instruments.js';
import { createAuction } from '../../api/auctions.js';
import { ApiError } from '../../api/errors.js';
import { renderWithProviders } from '../../test/render.jsx';

vi.mock('../../api/portfolio.js');
vi.mock('../../api/instruments.js');
vi.mock('../../api/auctions.js');

const holdings = {
  holdings: [
    { instrument: { id: 'i1', code: 'ARENA', name: 'Arena Cup Block B' }, ownedUnits: 3, listedUnits: 0, totalUnits: 3, faceValueTotalPaise: 600_000 },
    { instrument: { id: 'i2', code: 'EMPTY', name: 'Nothing Free' }, ownedUnits: 0, listedUnits: 2, totalUnits: 2, faceValueTotalPaise: 0 },
  ],
  totals: {},
};
const instrument = {
  id: 'i1', code: 'ARENA', name: 'Arena Cup Block B', faceValuePaise: 200_000, tickSizePaise: 100,
  pricing: { multiplierBps: 12_000, minPricePaise: 100, maxResalePricePaise: 240_000 },
};
const created = { auction: { id: 'a1', quantity: 2, status: 'ACTIVE' }, serverTime: '2026-12-20T10:00:00.000Z' };

beforeEach(() => {
  vi.resetAllMocks();
  getPortfolio.mockResolvedValue(holdings);
  getInstrument.mockResolvedValue(instrument);
});

async function loaded() {
  const onCreated = vi.fn();
  const view = renderWithProviders(<CreateAuctionForm onCreated={onCreated} />);
  await waitFor(() => expect(screen.getByLabelText('Starting price (₹)')).toHaveValue('2400'));
  return { ...view, onCreated };
}

describe('CreateAuctionForm', () => {
  it('only offers items with free tickets, and fills in sensible terms', async () => {
    await loaded();
    const select = screen.getByLabelText('Item');
    expect(within(select).getAllByRole('option')).toHaveLength(1);
    expect(within(select).getByRole('option')).toHaveTextContent('Arena Cup Block B (3 free)');
    expect(screen.getByLabelText('Minimum price (₹)')).toHaveValue('2000');
    expect(screen.getByLabelText('Price drop each step (₹)')).toHaveValue('40');
    expect(screen.getByLabelText('Time between drops (seconds)')).toHaveValue('30');
    expect(await screen.findByText(/Runs for 5 min 30 s/)).toBeInTheDocument();
  });

  it('starts the auction after a review, with paise amounts and a request key', async () => {
    const user = userEvent.setup();
    createAuction.mockResolvedValue(created);
    const { onCreated } = await loaded();

    const quantity = screen.getByLabelText('Tickets in the lot');
    await user.clear(quantity);
    await user.type(quantity, '2');
    await user.click(screen.getByRole('button', { name: 'Review auction' }));

    const dialog = screen.getByRole('dialog');
    expect(within(dialog).getByText('Start this auction?')).toBeInTheDocument();
    expect(createAuction).not.toHaveBeenCalled(); // not before the confirmation

    await user.click(within(dialog).getByRole('button', { name: 'Start auction' }));
    await waitFor(() =>
      expect(createAuction).toHaveBeenCalledWith(
        { instrumentId: 'i1', quantity: 2, startPricePaise: 240_000, minPricePaise: 200_000, decrementPaise: 4_000, intervalSeconds: 30 },
        expect.any(String)
      )
    );
    expect(await screen.findByText('Auction started for 2 tickets of Arena Cup Block B')).toBeInTheDocument();
    expect(onCreated).toHaveBeenCalledWith(created.auction);
  });

  it('checks the terms before asking for confirmation', async () => {
    const user = userEvent.setup();
    await loaded();

    const start = screen.getByLabelText('Starting price (₹)');
    await user.clear(start);
    await user.type(start, '2500');
    await user.click(screen.getByRole('button', { name: 'Review auction' }));

    expect(await screen.findByText(/maximum resale price is ₹2,400\.00/)).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(createAuction).not.toHaveBeenCalled();
  });

  it('retries after a network error with the same key, so it cannot happen twice', async () => {
    const user = userEvent.setup();
    createAuction
      .mockRejectedValueOnce(new ApiError({ code: 'NETWORK_ERROR', message: 'Cannot reach the server.' }))
      .mockResolvedValueOnce(created);
    await loaded();

    await user.click(screen.getByRole('button', { name: 'Review auction' }));
    const dialog = screen.getByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: 'Start auction' }));
    expect(await within(dialog).findByText(/safe to try again/)).toBeInTheDocument();

    await user.click(within(dialog).getByRole('button', { name: 'Start auction' }));
    await waitFor(() => expect(createAuction).toHaveBeenCalledTimes(2));
    expect(createAuction.mock.calls[1][1]).toBe(createAuction.mock.calls[0][1]);
  });

  it("shows the server's message when it refuses the auction", async () => {
    const user = userEvent.setup();
    createAuction.mockRejectedValue(new ApiError({ status: 422, code: 'PRICE_ABOVE_COLLAR', message: 'The starting price is above the market cap.' }));
    await loaded();

    await user.click(screen.getByRole('button', { name: 'Review auction' }));
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Start auction' }));

    expect(await screen.findByText('The starting price is above the market cap.')).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('explains when you have nothing to auction', async () => {
    getPortfolio.mockResolvedValue({ holdings: [holdings.holdings[1]], totals: {} });
    renderWithProviders(<CreateAuctionForm onCreated={vi.fn()} />);
    expect(await screen.findByText('You have no free tickets to auction')).toBeInTheDocument();
    expect(screen.queryByLabelText('Starting price (₹)')).not.toBeInTheDocument();
  });
});
