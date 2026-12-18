import { formatPaise } from '../../utils/money.js';

const ticketsText = (count) => (count === 1 ? '1 ticket' : `${count} tickets`);

/**
 * Who should be told what when an auction closes. Pure (no sockets), so it is easy to test.
 * `event` is what the auctions service announced: { reason, byAdmin, sellerId, buyerId, purchase, auction }.
 */
export function auctionNotifications({ reason, byAdmin = false, sellerId, buyerId, purchase, auction }) {
  const base = { createdAt: new Date().toISOString() };
  const data = { auctionId: auction.id, instrumentId: auction.instrumentId };
  const tickets = ticketsText(auction.quantity);
  const of = auction.instrument?.name ? ` of ${auction.instrument.name}` : '';

  if (reason === 'SOLD') {
    const saleData = { ...data, ...purchase };
    return [
      {
        userId: sellerId,
        notification: {
          ...base,
          type: 'AUCTION_SOLD',
          title: 'Auction sold',
          message: `Your auction of ${tickets}${of} sold at ${formatPaise(purchase.pricePaise)} each (${formatPaise(purchase.totalPaise)} in total)`,
          data: saleData,
        },
      },
      {
        userId: buyerId,
        notification: {
          ...base,
          type: 'AUCTION_PURCHASED',
          title: 'Purchase completed',
          message: `You bought ${tickets}${of} at ${formatPaise(purchase.pricePaise)} each`,
          data: saleData,
        },
      },
    ];
  }

  if (reason === 'EXPIRED') {
    return [
      {
        userId: sellerId,
        notification: {
          ...base,
          type: 'AUCTION_EXPIRED',
          title: 'Auction ended',
          message: `Your auction of ${tickets}${of} ended without a buyer. The tickets are back in your portfolio.`,
          data,
        },
      },
    ];
  }

  if (reason === 'CANCELLED' && byAdmin) {
    return [
      {
        userId: sellerId,
        notification: {
          ...base,
          type: 'AUCTION_CANCELLED',
          title: 'Auction cancelled',
          message: `An administrator cancelled your auction of ${tickets}${of}. The tickets are back in your portfolio.`,
          data,
        },
      },
    ];
  }

  return []; // a seller cancelling their own auction needs no notification
}