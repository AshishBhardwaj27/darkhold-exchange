import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, waitFor, within, act } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import Auctions from './Auctions.jsx';
import { SocketContext } from '../context/SocketContext.jsx';
import { listAuctions, listMyAuctions, acceptAuction, cancelAuction } from '../api/auctions.js';
import { getWallet } from '../api/wallet.js';
import { getPortfolio } from '../api/portfolio.js';
import { getInstrument } from '../api/instruments.js';
import { renderWithProviders } from '../test/render.jsx';
import { FakeSocket } from '../test/fakeSocket.js';

vi.mock('../api/auctions.js');
vi.mock('../api/wallet.js');
vi.mock('../api/portfolio.js');
vi.mock('../api/instruments.js');

let serverTime;
let auctionA;

// Started 12 seconds ago with a 60 second interval, so the price has not dropped yet and will not during the test.
function makeAuction(over = {}) {
  return {
    id: 'a1', instrumentId: 'i1', instrument: { id: 'i1', code: 'ARENA', name: 'Arena Cup Block B' }, quantity: 2, status: 'ACTIVE',
    startPricePaise: 230_000, minPricePaise: 190_000, decrementPaise: 10_000, intervalSeconds: 60,
    startsAt: new Date(Date.parse(serverTime) - 12_000).toISOString(),
    endsAt: new Date(Date.parse(serverTime) + 288_000).toISOString(),
    soldPricePaise: null, closedAt: null, createdAt: serverTime, ...over,
  };
}

function renderPage(socket = new FakeSocket()) {
  const view = renderWithProviders(
    <SocketContext.Provider value={{ socket, connected: true }}>
      <Auctions />
    </SocketContext.Provider>
  );
  return { ...view, socket };
}

beforeEach(() => {
  vi.resetAllMocks();
  serverTime = new Date().toISOString();
  auctionA = makeAuction();
  listAuctions.mockImplementation(async () => ({ items: [auctionA], nextCursor: null, serverTime }));
  listMyAuctions.mockResolvedValue({ items: [], nextCursor: null, serverTime });
  getWallet.mockResolvedValue({ availablePaise: 1_000_000, lockedPaise: 0, totalPaise: 1_000_000 });
  getPortfolio.mockResolvedValue({ holdings: [], totals: {} });
  getInstrument.mockResolvedValue(null);
});

describe('Auctions page', () => {
  it('shows a live auction with its current price and the next drop', async () => {
    renderPage();
    expect(await screen.findByText('Arena Cup Block B')).toBeInTheDocument();
    expect(screen.getByTestId('current-price')).toHaveTextContent('₹2,300.00');
    expect(screen.getByText(/Drops to ₹2,200\.00 in/)).toBeInTheDocument();
    expect(screen.getByRole('progressbar', { name: 'Price fallen so far' })).toHaveAttribute('aria-valuenow', '0');
  });

  it('buys after a review: nothing is sent before the confirmation, then once with a key', async () => {
    const user = userEvent.setup();
    acceptAuction.mockResolvedValue({
      auction: makeAuction({ status: 'SOLD', soldPricePaise: 230_000 }),
      purchase: { pricePaise: 230_000, quantity: 2, totalPaise: 460_000 },
      serverTime,
    });
    renderPage();
    await user.click(await screen.findByRole('button', { name: 'Buy now' }));

    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText('₹4,600.00')).toBeInTheDocument();
    expect(acceptAuction).not.toHaveBeenCalled();

    await user.click(within(dialog).getByRole('button', { name: 'Confirm purchase' }));
    await waitFor(() => expect(acceptAuction).toHaveBeenCalledWith('a1', expect.any(String)));
    expect(await screen.findByText('Bought 2 tickets for ₹4,600.00 (₹2,300.00 each)')).toBeInTheDocument();
  });

  it('will not let you confirm when your wallet cannot cover the lot', async () => {
    const user = userEvent.setup();
    getWallet.mockResolvedValue({ availablePaise: 100_000, lockedPaise: 0, totalPaise: 100_000 });
    renderPage();
    await user.click(await screen.findByRole('button', { name: 'Buy now' }));

    const dialog = await screen.findByRole('dialog');
    expect(await within(dialog).findByText(/costs ₹4,600\.00 but you have ₹1,000\.00 available/)).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: 'Confirm purchase' })).toBeDisabled();
  });

  it('shows Cancel instead of Buy on your own auction, and cancels after a confirmation', async () => {
    const user = userEvent.setup();
    listMyAuctions.mockResolvedValue({ items: [{ ...auctionA, role: 'SELLER' }], nextCursor: null, serverTime });
    cancelAuction.mockResolvedValue({ auction: { ...auctionA, status: 'CANCELLED' }, serverTime });
    renderPage();

    await user.click(await screen.findByRole('button', { name: 'Cancel auction' }));
    expect(screen.queryByRole('button', { name: 'Buy now' })).not.toBeInTheDocument();

    const dialog = await screen.findByRole('dialog');
    expect(cancelAuction).not.toHaveBeenCalled();
    await user.click(within(dialog).getByRole('button', { name: 'Cancel auction' }));
    await waitFor(() => expect(cancelAuction).toHaveBeenCalledWith('a1'));
    expect(await screen.findByText('Auction cancelled. Your tickets are back in your portfolio.')).toBeInTheDocument();
  });

  it('marks a card as sold the moment the server says so, and a new auction appears live', async () => {
    const { socket } = renderPage();
    await screen.findByText('Arena Cup Block B');

    act(() => socket.receive('auction:created', { auction: makeAuction({ id: 'a2', instrument: { id: 'i2', code: 'SHOW', name: 'Second Show' } }) }));
    expect(await screen.findByText('Second Show')).toBeInTheDocument();

    act(() => socket.receive('auction:closed', { auction: makeAuction({ status: 'SOLD', soldPricePaise: 230_000 }) }));
    expect(await screen.findByText('Sold')).toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: 'Buy now' })).toHaveLength(1); // only the second show is still for sale
  });

  it('lists your auctions with your role and their status', async () => {
    const user = userEvent.setup();
    listMyAuctions.mockResolvedValue({
      items: [{ ...makeAuction({ id: 'a9', status: 'SOLD', soldPricePaise: 210_000, closedAt: serverTime }), role: 'SELLER' }],
      nextCursor: null,
      serverTime,
    });
    renderPage();
    await user.click(await screen.findByRole('button', { name: 'My auctions' }));

    expect(await screen.findByText('Seller')).toBeInTheDocument();
    expect(screen.getByText('Sold')).toBeInTheDocument();
    expect(screen.getByText('₹2,100.00')).toBeInTheDocument();
  });

  it('says so when there are no live auctions', async () => {
    listAuctions.mockResolvedValue({ items: [], nextCursor: null, serverTime });
    renderPage();
    expect(await screen.findByText('No live auctions right now')).toBeInTheDocument();
  });
});
