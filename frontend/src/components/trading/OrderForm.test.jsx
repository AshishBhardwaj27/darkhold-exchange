import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import OrderForm from './OrderForm.jsx';
import { placeOrder } from '../../api/orders.js';
import { ApiError } from '../../api/errors.js';
import { renderWithProviders } from '../../test/render.jsx';

vi.mock('../../api/orders.js');

const instrument = {
  id: 'i1', name: 'Arena Cup Final', tickSizePaise: 100,
  pricing: { minPricePaise: 100, maxResalePricePaise: 240_000, multiplierBps: 12_000 },
};
const account = (over = {}) => ({ ready: true, availablePaise: 1_000_000, ownedFree: 3, listedUnits: 0, error: null, reload: vi.fn(), ...over });
const order = (over = {}) => ({ id: 'o1', side: 'BUY', type: 'LIMIT', status: 'OPEN', quantity: 2, filledQuantity: 0, remainingQuantity: 2, pricePaise: 230_000, cancelReason: null, ...over });

const setup = (props = {}) =>
  renderWithProviders(<OrderForm instrument={instrument} account={account()} marketStatus="ACTIVE" pickedPrice={null} onPlaced={vi.fn()} {...props} />);

async function fill(user, { price, quantity }) {
  if (price !== undefined) await user.type(screen.getByLabelText('Price (₹)'), price);
  if (quantity !== undefined) {
    const box = screen.getByLabelText('Quantity');
    await user.clear(box);
    await user.type(box, quantity);
  }
}

beforeEach(() => vi.resetAllMocks());

describe('OrderForm', () => {
  it('reviews, confirms and places a limit buy', async () => {
    const user = userEvent.setup();
    const onPlaced = vi.fn();
    placeOrder.mockResolvedValue({ order: order(), trades: [] });
    setup({ onPlaced });

    await fill(user, { price: '2300', quantity: '2' });
    await user.click(screen.getByRole('button', { name: 'Review buy order' }));

    const dialog = screen.getByRole('dialog');
    expect(within(dialog).getByText('₹4,600.00')).toBeInTheDocument();
    expect(placeOrder).not.toHaveBeenCalled(); // nothing is sent before the user confirms

    await user.click(within(dialog).getByRole('button', { name: 'Confirm buy' }));
    await waitFor(() => expect(placeOrder).toHaveBeenCalledTimes(1));
    expect(placeOrder).toHaveBeenCalledWith(
      { instrumentId: 'i1', side: 'BUY', type: 'LIMIT', quantity: 2, pricePaise: 230_000 },
      expect.any(String)
    );
    expect(onPlaced).toHaveBeenCalled();
    expect(await screen.findByText(/waiting in the order book/)).toBeInTheDocument(); // the toast
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('shows rule violations instead of opening the dialog', async () => {
    const user = userEvent.setup();
    setup();

    await fill(user, { price: '2500' });
    await user.click(screen.getByRole('button', { name: 'Review buy order' }));

    expect(screen.getByText('The maximum resale price is ₹2,400.00 (1.20x face value)')).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(placeOrder).not.toHaveBeenCalled();
  });

  it('warns when the wallet cannot cover the order', async () => {
    const user = userEvent.setup();
    setup({ account: account({ availablePaise: 100_000 }) });

    await fill(user, { price: '2300', quantity: '1' });
    await user.click(screen.getByRole('button', { name: 'Review buy order' }));

    expect(screen.getByRole('alert')).toHaveTextContent('needs ₹2,300.00 but you have ₹1,000.00');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('selling is limited to the tickets you own', async () => {
    const user = userEvent.setup();
    setup();

    await user.click(screen.getByRole('button', { name: 'Sell' }));
    await fill(user, { price: '2300', quantity: '5' });
    await user.click(screen.getByRole('button', { name: 'Review sell order' }));

    expect(screen.getByText('You have 3 tickets available to sell')).toBeInTheDocument();
  });

  it('a market order has no price box and shows the worst-case reserve', async () => {
    const user = userEvent.setup();
    setup();

    await user.click(screen.getByRole('button', { name: 'Market' }));
    expect(screen.queryByLabelText('Price (₹)')).not.toBeInTheDocument();
    expect(screen.getByText('Reserved (at most)')).toBeInTheDocument();
    expect(screen.getByText('₹2,400.00')).toBeInTheDocument();
  });

  it('shows the server\'s message when it refuses the order, and closes the dialog', async () => {
    const user = userEvent.setup();
    placeOrder.mockRejectedValue(new ApiError({ status: 422, code: 'PRICE_ABOVE_COLLAR', message: 'The collar was lowered a moment ago' }));
    setup();

    await fill(user, { price: '2300' });
    await user.click(screen.getByRole('button', { name: 'Review buy order' }));
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Confirm buy' }));

    expect(await screen.findByText('The collar was lowered a moment ago')).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('after a network error the dialog stays open and a retry reuses the same idempotency key', async () => {
    const user = userEvent.setup();
    placeOrder
      .mockRejectedValueOnce(new ApiError({ code: 'NETWORK_ERROR', message: 'Cannot reach the server.' }))
      .mockResolvedValueOnce({ order: order(), trades: [] });
    setup();

    await fill(user, { price: '2300' });
    await user.click(screen.getByRole('button', { name: 'Review buy order' }));
    const dialog = screen.getByRole('dialog');

    await user.click(within(dialog).getByRole('button', { name: 'Confirm buy' }));
    expect(await within(dialog).findByText(/safe to try again/)).toBeInTheDocument();

    await user.click(within(dialog).getByRole('button', { name: 'Confirm buy' }));
    await waitFor(() => expect(placeOrder).toHaveBeenCalledTimes(2));
    expect(placeOrder.mock.calls[1][1]).toBe(placeOrder.mock.calls[0][1]); // the SAME key: it cannot be placed twice
  });

  it('a price clicked in the order book fills the price box', () => {
    setup({ pickedPrice: { price: 225_000, at: 1 } });
    expect(screen.getByLabelText('Price (₹)')).toHaveValue('2250');
  });

  it('cannot place orders in a halted market', () => {
    setup({ marketStatus: 'HALTED' });
    expect(screen.getByText(/Trading in this market is halted/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Review buy order' })).toBeDisabled();
  });
});