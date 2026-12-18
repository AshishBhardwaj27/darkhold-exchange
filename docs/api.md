# API reference

Base URL (local): `http://localhost:4000/api/v1`. Real-time events: [realtime.md](realtime.md).

## Conventions

- **Authentication:** `Authorization: Bearer <token>` (from register or login).
- **Success:** a plain JSON object, for example `{ "user": { ... } }`.
- **Errors:** always this shape. Switch on `code`, not `message`.
  ```json
  { "error": { "code": "VALIDATION_ERROR", "message": "...", "details": [], "requestId": "uuid" } }
  ```
- **Money:** always integer **paise** (₹1 = 100 paise).
- **Idempotency:** requests that move money or create tickets or orders require an `Idempotency-Key` header (8-128 characters,
  a UUID is ideal). Repeating the same key and body returns the original result with `Idempotent-Replayed: true`. The same key
  with a different body is `422 IDEMPOTENCY_KEY_REUSED`. Failed operations are not remembered.
- **Pagination:** list endpoints take `limit` and `cursor` and return `{ items, nextCursor }` (`nextCursor` is null on the last page).
- **Headers:** every response has `X-Request-Id`. Rate limits are reported in `RateLimit-*` headers.
- **Unknown fields** in a request body or query string are rejected with `VALIDATION_ERROR`.

## Auth

| Method | Path | Auth | Body | Success |
|---|---|---|---|---|
| POST | `/auth/register` | no | `email, username, password, fullName, phone?` | `201 { user, token }` |
| POST | `/auth/login` | no | `email, password` | `200 { user, token }` |
| POST | `/auth/logout` | yes | none | `204`. Invalidates all of the user's tokens and closes their sockets |
| GET | `/auth/me` | yes | none | `200 { user }` |

Passwords: 8-72 characters with at least one letter and one number. Usernames: 3-20 characters, `a-z 0-9 _`.
User object: `{ id, email, username, fullName, phone, role, createdAt }`.

## Users

| Method | Path | Body | Success |
|---|---|---|---|
| GET | `/users/me` | none | `200 { user }` |
| PATCH | `/users/me` | `fullName?`, `phone?` (null clears) | `200 { user }` |

## Wallet (login required)

| Method | Path | Body or query | Success |
|---|---|---|---|
| GET | `/wallet` | none | `{ wallet: { availablePaise, lockedPaise, totalPaise, updatedAt } }` |
| POST | `/wallet/deposits` | `{ amountPaise }` (100 to 100,000,000) + key | `201 { wallet, transaction }` |
| POST | `/wallet/withdrawals` | `{ amountPaise }` + key | `201 { wallet, transaction }` |
| GET | `/wallet/transactions` | `limit, cursor` | `{ items, nextCursor }`, newest first |

Transaction entry: `{ id, transactionId, type, description, bucket (AVAILABLE or LOCKED), direction, amountPaise, deltaPaise, createdAt }`.

## Catalog (public)

| Method | Path | Query | Success |
|---|---|---|---|
| GET | `/categories` | none | `{ items: [{ id, slug, name, description, maxResaleBps, isSeed }] }` |
| GET | `/instruments` | `q, category (slug), status, limit, cursor` | `{ items, nextCursor }` |
| GET | `/instruments/:id` | none | `{ instrument }` |

Instrument: `{ id, code, name, description, category, faceValuePaise, tickSizePaise, status, isSeed,
pricing: { multiplierBps, multiplierSource (CATEGORY or INSTRUMENT), minPricePaise, maxResalePricePaise },
supply: { totalUnits, listedUnits }, createdAt }`.

**Price collar:** a limit price must be a multiple of `tickSizePaise`, at least `minPricePaise`, and at most
`maxResalePricePaise` (face value × multiplier, rounded down to the price step).

## Portfolio (login required)

| Method | Path | Query | Success |
|---|---|---|---|
| GET | `/portfolio` | none | `{ holdings: [{ instrument, ownedUnits, listedUnits, totalUnits, faceValueTotalPaise }], totals }` |
| GET | `/portfolio/units` | `instrumentId, status, limit, cursor` | `{ items, nextCursor }` (each ticket with its serial number) |

## Orders (login required)

| Method | Path | Notes |
|---|---|---|
| POST | `/orders` | Needs a key. Body: `{ instrumentId, side (BUY or SELL), type (LIMIT or MARKET), quantity (1-1000), pricePaise (LIMIT only) }`. `201 { order, trades }` |
| GET | `/orders` | `view (all, open, history), status, instrumentId, side, limit, cursor`. Each item adds `instrument` and `filledValuePaise` |
| GET | `/orders/:id` | `{ order, trades }`. 404 for other users' orders |
| DELETE | `/orders/:id` | Cancels. `200 { order, trades }`. Cancelling twice is harmless. Works on halted markets |

Order: `{ id, instrumentId, side, type, pricePaise, quantity, filledQuantity, remainingQuantity,
status (ACCEPTED, OPEN, PARTIALLY_FILLED, FILLED, CANCELLED), cancelReason, sequence, createdAt, updatedAt }`.

Rules: a BUY reserves `price × quantity` (a MARKET buy reserves the collar cap per ticket and is refunded what it does not
use). A SELL locks that many of your free tickets. Trades happen at the **resting** order's price. MARKET orders never
rest: the unfilled part is cancelled (`UNFILLED_MARKET_REMAINDER`). A user is never matched with their own orders
(`SELF_TRADE_PREVENTED`). A replayed request returns the order's *current* state.

## Trades (login required)

| Method | Path | Query | Success |
|---|---|---|---|
| GET | `/trades/mine` | `side, instrumentId, limit, cursor` | `{ items, nextCursor }` |

Trade item (from your side, never revealing the counterparty): `{ id, instrumentId, instrument, sequence, side, role (TAKER or MAKER),
orderId, pricePaise, quantity, totalPaise, source (REAL or SIMULATED), executedAt }`.

## Market data (public)

| Method | Path | Query | Success |
|---|---|---|---|
| GET | `/markets/summary` | none | `{ basis, items: [{ instrumentId, code, name, status, isSeed, lastPricePaise, high24hPaise, low24hPaise, volume24hUnits, change24hBps }] }` |
| GET | `/markets/:id/book` | `depth` (1-50, default 10) | `{ status, epoch, seq, bids, asks, bestBid, bestAsk, spread, lastTradeSequence }` (levels: `{ price, quantity, orderCount }`, best first) |
| GET | `/markets/:id/depth` | `levels` (1-50) | cumulative `{ price, quantity, cumulativeQuantity }` per side, for the depth chart |
| GET | `/markets/:id/ticker` | none | last price, 24h open, high, low, volume, change (`change24hBps`: 500 = +5.00%), best bid and ask, spread |
| GET | `/markets/:id/trades` | `limit, cursor (a trade sequence number)` | anonymised recent trades, each labelled `source` |

Statistics are computed from `REAL` trades only (`basis: "REAL_TRADES"`).

## Auctions

A Dutch auction: the price falls on a schedule and the first buyer to accept pays the price at that moment. Details and
rules: [auctions.md](auctions.md).

| Method | Path | Auth | Notes |
|---|---|---|---|
| POST | `/auctions` | yes | Needs a key. `{ instrumentId, quantity (1-100), startPricePaise, minPricePaise, decrementPaise, intervalSeconds }`. `201 { auction, serverTime }`. Locks the tickets |
| GET | `/auctions` | no | `status` (default `ACTIVE`), `instrumentId`, `limit`, `cursor`. `{ items, nextCursor, serverTime }` |
| GET | `/auctions/mine` | yes | `role` (seller, buyer, all), `status`, `limit`, `cursor`. Each item has `role` |
| GET | `/auctions/:id` | no | `{ auction, serverTime }` |
| POST | `/auctions/:id/accept` | yes | Needs a key. Buys the whole lot at the current price. `201 { auction, purchase, serverTime }` |
| DELETE | `/auctions/:id` | yes | The seller cancels. Cancelling twice is harmless |

Auction: `{ id, instrumentId, instrument, quantity, status (ACTIVE, SOLD, EXPIRED, CANCELLED), startPricePaise, minPricePaise,
decrementPaise, intervalSeconds, currentPricePaise (null once closed), nextDropAt, soldPricePaise, startsAt, endsAt, closedAt }`.
Clients compute the live price from the terms and `serverTime`.

New error codes: `AUCTION_NOT_FOUND` (404), `AUCTION_ALREADY_SOLD`, `AUCTION_CANCELLED`, `AUCTION_EXPIRED`,
`AUCTION_NOT_CANCELLABLE`, `MARKET_HALTED` (409), `SELF_PURCHASE`, `INSUFFICIENT_FUNDS`, `INSUFFICIENT_UNITS`, `AUCTION_PRICE_RANGE`,
`AUCTION_DECREMENT_TOO_LARGE`, `AUCTION_INTERVAL_OUT_OF_RANGE`, `AUCTION_TOO_LONG`, `AUCTION_QUANTITY_INVALID`,
`PRICE_ABOVE_COLLAR`, `PRICE_BELOW_MINIMUM`, `INVALID_PRICE_TICK` (422).

## Admin (ADMIN role)

| Method | Path | Notes |
|---|---|---|
| POST | `/admin/categories` | `{ slug, name, description?, maxResaleBps? }` (10000-50000, default 12000) |
| PATCH | `/admin/categories/:id` | any of `name, description, maxResaleBps` |
| POST | `/admin/instruments` | `{ code, name, description?, categoryId, faceValuePaise, tickSizePaise?, maxResaleBpsOverride? }` |
| PATCH | `/admin/instruments/:id` | any of `name, description, maxResaleBpsOverride` (null clears). Face value, code, category and price step are fixed |
| POST | `/admin/instruments/:id/grant-units` | `{ userId, quantity (1-1000) }` + key. Mints tickets |
| POST | `/admin/markets/:id/halt` | no body |
| POST | `/admin/markets/:id/resume` | Runs the consistency checks first. `409 MARKET_INCONSISTENT` if they fail |
| GET | `/admin/markets/:id/invariants` | `{ ok, problems, stats }` |
| POST | `/admin/markets/:id/rebuild` | Rebuilds the in-memory book from the database, returns the same report |
| GET | `/admin/users` | `q, role, status, limit, cursor` |
| PATCH | `/admin/users/:id/status` | `{ status: ACTIVE or SUSPENDED }`. Suspending also ends their sessions |
| GET | `/admin/audit-logs` | `action, entityType, actorId, limit, cursor` |
| GET | `/admin/ledger/integrity` | `{ ok, problems, stats }` (scans the whole ledger) |
| GET | `/admin/rejected-orders` | `reasonCode, instrumentId, limit, cursor` |
| GET | `/analytics/rejections` | `from, to` (ISO dates): counts by reason, market and day |
| GET | `/analytics/volume` | `from, to`: totals, by day, by market (REAL trades only) |
| POST | `/admin/auctions/:id/cancel` | Cancels any active auction and returns its tickets. The seller is notified |
| GET | `/admin/auctions/invariants` | `{ ok, problems, stats }`: tickets, locks and ledger entries of every auction |

## System (not under /api/v1)

| Path | Purpose |
|---|---|
| `GET /health` | Liveness |
| `GET /ready` | Readiness (checks the database) |
| `GET /internal/metrics` | Process CPU, event loop and memory. Only exists when `BENCH_METRICS=true` (load tests) |

## Error codes

| Code | Status | Meaning |
|---|---|---|
| `VALIDATION_ERROR` | 400 | Bad input; see `details` (`location`, `field`, `message`) |
| `INVALID_JSON`, `PAYLOAD_TOO_LARGE` | 400, 413 | Unreadable or oversized body |
| `NOT_FOUND`, `*_NOT_FOUND` | 404 | Unknown route or record (`ORDER_NOT_FOUND`, `INSTRUMENT_NOT_FOUND`, `USER_NOT_FOUND`, `CATEGORY_NOT_FOUND`) |
| `AUTH_REQUIRED`, `INVALID_TOKEN`, `TOKEN_EXPIRED`, `SESSION_REVOKED` | 401 | Not signed in, or the session ended |
| `INVALID_CREDENTIALS` | 401 | Wrong email or password (the message does not say which) |
| `FORBIDDEN`, `ACCOUNT_SUSPENDED` | 403 | Not allowed |
| `EMAIL_TAKEN`, `USERNAME_TAKEN`, `CATEGORY_SLUG_TAKEN`, `INSTRUMENT_CODE_TAKEN` | 409 | Already exists |
| `IDEMPOTENCY_KEY_REQUIRED`, `IDEMPOTENCY_KEY_INVALID` | 400 | Missing or malformed key |
| `IDEMPOTENCY_KEY_REUSED` | 422 | The key was used for a different request |
| `INSUFFICIENT_FUNDS`, `INSUFFICIENT_UNITS` | 422 | Not enough money or free tickets |
| `PRICE_ABOVE_COLLAR`, `PRICE_BELOW_MINIMUM`, `INVALID_PRICE_TICK` | 422 | The price breaks the market's rules (the message states the limit) |
| `UNITS_UNAVAILABLE`, `MARKET_HALTED`, `ORDER_NOT_CANCELLABLE`, `MARKET_INCONSISTENT` | 409 | State conflict |
| `CANNOT_MODIFY_SELF` | 422 | An admin cannot change their own status |
| `RATE_LIMITED` | 429 | Too many requests (see `Retry-After`) |
| `MARKET_BUSY` | 503 | Too many orders waiting for this market |
| `ORDER_PROCESSING_FAILED`, `CANCEL_FAILED` | 500 | Nothing was changed. Safe to retry |
| `INTERNAL_ERROR` | 500 | Unexpected. Quote the `requestId` |