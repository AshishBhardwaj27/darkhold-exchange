import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import OrdersPanel from './OrdersPanel.jsx';
import { listOrders, cancelOrder } from '../../api/orders.js';
import { renderWithProviders } from '../../test/render.jsx';

vi.mock('../../api/orders.js');

const row = (over = {}) => ({
  id: 'o1', side: 'SELL', type: 'LIMIT', pricePaise: 230_000, quantity: 3, filledQuantity: 1, remainingQuantity: 2,
  status: 'PARTIALLY_FILLED', cancelReason: null, filledValuePaise: 230_000, createdAt: '2026-12-14T10:00:00Z',
  instrument: { id: 'i1', code: 'ARENA-27', name: 'Arena' }, ...over,
});

beforeEach(() => vi.resetAllMocks());

describe('OrdersPanel', () => {
  it('lists open orders and cancels one after confirmation', async () => {
    const user = userEvent.setup();
    listOrders.mockResolvedValue({ items: [row()], nextCursor: null });
    cancelOrder.mockResolvedValue({});
    renderWithProviders(<OrdersPanel />);

    expect(await screen.findByText('ARENA-27')).toBeInTheDocument();
    expect(listOrders).toHaveBeenCalledWith(expect.objectContaining({ view: 'open' }));
    expect(screen.getByText('₹2,300.00')).toBeInTheDocument();
    expect(screen.getByText('1/3')).toBeInTheDocument();
    expect(screen.getByText('Partly filled')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(cancelOrder).not.toHaveBeenCalled(); // asks first
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Yes, cancel order' }));

    await waitFor(() => expect(cancelOrder).toHaveBeenCalledWith('o1'));
    await waitFor(() => expect(listOrders).toHaveBeenCalledTimes(2)); // the list refreshed
    expect(await screen.findByText(/Order cancelled/)).toBeInTheDocument();
  });

  it('"Keep order" leaves everything alone', async () => {
    const user = userEvent.setup();
    listOrders.mockResolvedValue({ items: [row()], nextCursor: null });
    renderWithProviders(<OrdersPanel />);

    await user.click(await screen.findByRole('button', { name: 'Cancel' }));
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Keep order' }));

    expect(cancelOrder).not.toHaveBeenCalled();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('shows an empty state', async () => {
    listOrders.mockResolvedValue({ items: [], nextCursor: null });
    renderWithProviders(<OrdersPanel />);
    expect(await screen.findByText('No open orders')).toBeInTheDocument();
  });

  it('history shows the average fill price and loads more pages', async () => {
    const user = userEvent.setup();
    listOrders.mockImplementation(async (params) => {
      if (params.view === 'history' && !params.cursor) {
        return { items: [row({ id: 'h1', status: 'FILLED', quantity: 2, filledQuantity: 2, filledValuePaise: 405_000 })], nextCursor: 'cur1' };
      }
      if (params.view === 'history') {
        return { items: [row({ id: 'h2', status: 'CANCELLED', filledQuantity: 0, filledValuePaise: 0 })], nextCursor: null };
      }
      return { items: [], nextCursor: null };
    });
    renderWithProviders(<OrdersPanel />);

    await user.click(await screen.findByRole('button', { name: 'Order history' }));
    expect(await screen.findByText('₹2,025.00')).toBeInTheDocument(); // 405,000 / 2 tickets
   expect(screen.getByRole('cell', { name: 'Filled' })).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Load more' }));
    await waitFor(() => expect(listOrders).toHaveBeenCalledWith(expect.objectContaining({ view: 'history', cursor: 'cur1' })));
    expect(await screen.findByText('Cancelled')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Load more' })).not.toBeInTheDocument();
  });
});