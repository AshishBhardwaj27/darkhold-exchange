import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import OrderBook from './OrderBook.jsx';
import { createBook, toLadder } from '../../utils/bookSync.js';

const ladder = toLadder(createBook({
  epoch: 'e', seq: 0, status: 'ACTIVE',
  bids: [{ price: 190_000, quantity: 2, orderCount: 1 }],
  asks: [{ price: 220_000, quantity: 3, orderCount: 1 }, { price: 230_000, quantity: 4, orderCount: 1 }],
}));

describe('OrderBook', () => {
  it('shows offers above the spread and bids below, with quantities and totals', () => {
    render(<OrderBook ladder={ladder} />);

    expect(screen.getByText('₹2,200.00')).toBeInTheDocument();
    expect(screen.getByText('₹2,300.00')).toBeInTheDocument();
    expect(screen.getByText('₹1,900.00')).toBeInTheDocument();
    expect(screen.getByText('₹300.00')).toBeInTheDocument(); // the spread
    expect(screen.getByText('7')).toBeInTheDocument(); // cumulative offers at ₹2,300
  });

  it('puts the best offer closest to the spread', () => {
    render(<OrderBook ladder={ladder} />);
    const prices = screen.getAllByRole('button').map((button) => button.textContent);
    expect(prices[0]).toContain('₹2,300.00'); // worst offer at the top
    expect(prices[1]).toContain('₹2,200.00'); // best offer just above the spread
    expect(prices[2]).toContain('₹1,900.00'); // best bid just below it
  });

  it('reports the clicked price in paise', async () => {
    const onPickPrice = vi.fn();
    render(<OrderBook ladder={ladder} onPickPrice={onPickPrice} />);

    await userEvent.click(screen.getByText('₹2,200.00'));
    expect(onPickPrice).toHaveBeenCalledWith(220_000);
  });

  it('explains an empty side and a missing book', () => {
    const empty = toLadder(createBook({ epoch: 'e', seq: 0, status: 'ACTIVE', bids: [], asks: [] }));
    const { rerender } = render(<OrderBook ladder={empty} />);
    expect(screen.getByText('No offers to buy yet')).toBeInTheDocument();
    expect(screen.getByText('No bids yet')).toBeInTheDocument();

    rerender(<OrderBook ladder={null} loading />);
    expect(screen.getByText('Loading order book…')).toBeInTheDocument();
  });
});