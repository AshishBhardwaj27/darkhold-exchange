import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, waitFor, within  } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import OrdersPage from './OrdersPage.jsx';
import { listOrders } from '../api/orders.js';
import { getMarketSummaries } from '../api/markets.js';
import { renderWithProviders } from '../test/render.jsx';

vi.mock('../api/orders.js');
vi.mock('../api/markets.js');

const order = {
  id: 'o1', side: 'BUY', type: 'LIMIT', pricePaise: 230_000, quantity: 2, filledQuantity: 2, remainingQuantity: 0,
  status: 'FILLED', cancelReason: null, filledValuePaise: 460_000, createdAt: '2026-12-14T10:00:00Z',
  instrument: { id: 'i1', code: 'ARENA', name: 'Arena' },
};

beforeEach(() => {
  vi.resetAllMocks();
  listOrders.mockResolvedValue({ items: [order], nextCursor: null });
  getMarketSummaries.mockResolvedValue({ items: [{ instrumentId: 'i1', name: 'Arena Cup Final', code: 'ARENA' }] });
});

describe('Orders page', () => {
  it('lists all orders by default, showing the average price for a finished order', async () => {
    renderWithProviders(<OrdersPage />);

    expect(await screen.findByText('ARENA')).toBeInTheDocument();
    expect(listOrders).toHaveBeenCalledWith(expect.objectContaining({ view: 'all' }));
    expect(screen.getByText('₹2,300.00')).toBeInTheDocument(); // 460,000 / 2
    expect(within(screen.getByRole('table')).getByText('Filled', { selector: 'span' })).toBeInTheDocument(); // the badge, not the dropdown option
  });

  it('sends each filter to the server and starts again from the first page', async () => {
    const user = userEvent.setup();
    renderWithProviders(<OrdersPage />);
    await screen.findByText('ARENA');

    await user.selectOptions(screen.getByLabelText('Show'), 'open');
    await waitFor(() => expect(listOrders).toHaveBeenCalledWith(expect.objectContaining({ view: 'open' })));

    await user.selectOptions(screen.getByLabelText('Side'), 'SELL');
    await waitFor(() => expect(listOrders).toHaveBeenCalledWith(expect.objectContaining({ view: 'open', side: 'SELL' })));

    await user.selectOptions(await screen.findByRole('combobox', { name: 'Market' }), 'i1');
    await waitFor(() => expect(listOrders).toHaveBeenCalledWith(expect.objectContaining({ instrumentId: 'i1' })));
  });
});