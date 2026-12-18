import { describe, it, expect } from 'vitest';
import { auctionNotifications } from '../../src/modules/websocket/auction.notifications.js';
import { formatPaise } from '../../src/utils/money.js';

const auction = { id: 'a1', instrumentId: 'i1', quantity: 2, instrument: { name: 'Arena Cup Block B' } };
const purchase = { pricePaise: 200_000, quantity: 2, totalPaise: 400_000 };

describe('auction notifications', () => {
  it('tells both the seller and the buyer about a sale, each in their own words', () => {
    const [seller, buyer, ...rest] = auctionNotifications({ reason: 'SOLD', sellerId: 's1', buyerId: 'b1', purchase, auction });
    expect(rest).toEqual([]);
    expect(seller.userId).toBe('s1');
    expect(seller.notification).toMatchObject({ type: 'AUCTION_SOLD', title: 'Auction sold' });
    expect(seller.notification.message).toContain('2 tickets of Arena Cup Block B');
    expect(seller.notification.message).toContain(formatPaise(400_000));
    expect(buyer.userId).toBe('b1');
    expect(buyer.notification).toMatchObject({ type: 'AUCTION_PURCHASED', data: { auctionId: 'a1', pricePaise: 200_000 } });
  });

  it('tells the seller when an auction ends unsold', () => {
    const [only, ...rest] = auctionNotifications({ reason: 'EXPIRED', sellerId: 's1', buyerId: null, purchase: null, auction });
    expect(rest).toEqual([]);
    expect(only).toMatchObject({ userId: 's1', notification: { type: 'AUCTION_EXPIRED' } });
  });

  it('only tells the seller about a cancellation when an admin did it', () => {
    expect(auctionNotifications({ reason: 'CANCELLED', byAdmin: false, sellerId: 's1', auction })).toEqual([]);
    const [only] = auctionNotifications({ reason: 'CANCELLED', byAdmin: true, sellerId: 's1', auction });
    expect(only).toMatchObject({ userId: 's1', notification: { type: 'AUCTION_CANCELLED' } });
  });

  it('uses singular wording for one ticket', () => {
    const [seller] = auctionNotifications({ reason: 'SOLD', sellerId: 's1', buyerId: 'b1', purchase, auction: { ...auction, quantity: 1 } });
    expect(seller.notification.message).toContain('1 ticket of');
  });
});