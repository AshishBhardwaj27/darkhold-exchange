import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import MarketsPreview from './MarketsPreview.jsx';
import { getMarketSummaries } from '../api/markets.js';
import { ApiError } from '../api/errors.js';

vi.mock('../api/markets.js');

const row = (overrides = {}) => ({
  instrumentId: '1', code: 'ARENA-27', name: 'Arena Cup Final', status: 'ACTIVE', isSeed: true,
  lastPricePaise: 230000, change24hBps: 500, volume24hUnits: 12, ...overrides,
});

beforeEach(() => vi.resetAllMocks());

describe('MarketsPreview', () => {
  it('shows a loading state first', () => {
    getMarketSummaries.mockReturnValue(new Promise(() => {}));
    render(<MarketsPreview />);
    expect(screen.getByText('Loading markets…')).toBeInTheDocument();
  });

  it('shows markets with formatted prices, changes and a Demo badge', async () => {
    getMarketSummaries.mockResolvedValue({ items: [row(), row({ instrumentId: '2', code: 'X', name: 'Quiet Market', isSeed: false, lastPricePaise: null, change24hBps: null })] });
    render(<MarketsPreview />);

    expect(await screen.findByText('Arena Cup Final')).toBeInTheDocument();
    expect(screen.getByText('₹2,300.00')).toBeInTheDocument();
    expect(screen.getByText('+5.00%')).toBeInTheDocument();
    expect(screen.getAllByText('Demo')).toHaveLength(1); // only the seeded market is labelled
    expect(screen.getAllByText('—').length).toBeGreaterThan(0); // the market with no trades
  });

  it('shows an empty state when there are no markets', async () => {
    getMarketSummaries.mockResolvedValue({ items: [] });
    render(<MarketsPreview />);
    expect(await screen.findByText('No markets yet')).toBeInTheDocument();
  });

  it('shows the error and lets you retry', async () => {
    getMarketSummaries.mockRejectedValueOnce(new ApiError({ code: 'NETWORK_ERROR', message: 'Cannot reach the server.' }));
    getMarketSummaries.mockResolvedValueOnce({ items: [row()] });
    render(<MarketsPreview />);

    expect(await screen.findByRole('alert')).toHaveTextContent('Cannot reach the server.');
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('Arena Cup Final')).toBeInTheDocument();
  });
});