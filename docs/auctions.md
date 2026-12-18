# Dutch auctions

> **Status:** complete. Backend (13a, 13b) and the React page (13c): live auctions with a falling price, buy and cancel with
> confirmation, a start-an-auction form with a schedule preview, and "my auctions". Seed data does not include demo auctions yet.

## What it is

A seller offers a lot of tickets at a high starting price. The price falls on a fixed schedule. The first buyer to accept pays
the price at that moment. If nobody accepts, the auction expires and the tickets return to the seller.

## Terms

| Term | Meaning | Rules |
|---|---|---|
| `quantity` | Tickets in the lot (the whole lot sells together) | 1 to 100, all owned and free |
| `startPricePaise` | Price at the start | A multiple of the price step, at most the market's price cap |
| `minPricePaise` | The floor | A multiple of the price step, below the start, not below the market's minimum |
| `decrementPaise` | Price drop per interval | A multiple of the price step, no larger than start minus floor |
| `intervalSeconds` | Time between drops | 5 seconds to 24 hours |

The price after *k* drops is `max(min, start − k × decrement)`. The floor is reached after `ceil((start − min) / decrement)`
drops. The auction then stays open at the floor for one more interval ("last call") and expires. At most 1,000 drops and 7 days.

## Concurrency (the part that matters)

Several buyers can click at the same moment. Exactly one may win.

- Accepting runs through a **per-auction queue** (the same mechanism as the per-market order queue), so two accepts for one auction
  never interleave.
- Inside one transaction, the sale is claimed with a **conditional update** (`status: ACTIVE` to `SOLD`). If another request got
  there first the update matches nothing and the buyer gets a clear "already sold" error.
- The same transaction moves the money (buyer to seller, ledger reference `auction:<id>`, so it can only be settled once), transfers
  the tickets, and writes the audit log. Everything commits together or not at all.
- **Expiry is also an atomic claim** (`ACTIVE` and `endsAt <= now` to `EXPIRED`), so it is safe even with several server processes,
  and a sweep also runs at startup to recover auctions that expired while the server was down.

Redis is not needed and would not make this safer. Correctness comes from the conditional update and the transaction.

## Tickets

Creating an auction locks the seller's specific tickets (`LOCKED_AUCTION`, `lockedByAuctionId`), so they cannot be sold on the
order book at the same time. Sale transfers them to the buyer. Expiry or cancellation unlocks them.

## Real-time

Events (planned): `auction:created` and `auction:closed` (sold, expired or cancelled), plus a notification to the seller on a sale.
The current price is not pushed. Clients compute it from the terms and the server time, which every response includes.

## API

### Planned API (Milestone 13a)

| Method | Path | Notes |
|---|---|---|
| POST | `/auctions` | Create (needs an `Idempotency-Key`) |
| GET | `/auctions` | Public list: `status`, `instrumentId`, pagination |
| GET | `/auctions/:id` | One auction, with `currentPricePaise` and `serverTime` |
| POST | `/auctions/:id/accept` | Buy at the current price (needs an `Idempotency-Key`) |
| DELETE | `/auctions/:id` | The seller cancels while it is still active |
| GET | `/auctions/mine` | Auctions you sold or bought |

### Planned API (Milestone 13b)

| Method | Path | Notes |
|---|---|---|
| POST | `/admin/auctions/:id/cancel` | Admin cancel |

## Invariants

- An active auction's tickets are locked by it, exactly `quantity` of them.
- A sold auction's tickets belong to the buyer and it has exactly one ledger transaction.
- No ticket is locked by an auction that is not active.
- Sold price is at most the start price, at least the floor, and at most the market's cap at the time of sale.

## Not in v1

Scheduled starts, partial lots, hidden reserve prices, auction fees, and feeding auction sales into the market ticker.

## The page (`/auctions`)

- **Live auctions:** the list is loaded over REST after joining the `auctions` room, then kept current by `auction:created` and
  `auction:closed`. A closed auction stays on screen for a few seconds so you can see it was sold.
- **The price:** computed in the browser from the terms and the server's clock (`serverTime` from each response), using the same
  maths as the server. The server charges the price at the moment it processes the purchase, which is never higher than what
  you saw.
- **Buying:** a review dialog shows the total and your balance. The request carries an idempotency key, and a network retry reuses it.
- **Starting an auction:** the form checks the market's rules as you type (price step, cap, minimum, ticket count) and previews the
  schedule. The server re-checks everything.
