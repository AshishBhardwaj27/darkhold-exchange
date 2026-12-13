# API Reference

Base URL (local): `http://localhost:4000/api/v1`

## Conventions

- **Auth:** send `Authorization: Bearer <token>` on protected endpoints.
- **Success:** a plain JSON object, e.g. `{ "user": { ... } }`.
- **Errors:** always this shape; switch on `code`, not `message`.
  ```json
  { "error": { "code": "VALIDATION_ERROR", "message": "...", "details": [], "requestId": "uuid" } }
  ```
- Every response has an `X-Request-Id` header (also `requestId` in errors).
- Rate limits: `RateLimit-*` headers; `429` with code `RATE_LIMITED`.
- Money is always integer **paise** (added from the wallet milestone onward).

## Auth

| Method | Path | Auth | Body | Success |
|---|---|---|---|---|
| POST | `/auth/register` | no | `email, username, password, fullName, phone?` | `201 { user, token }` |
| POST | `/auth/login` | no | `email, password` | `200 { user, token }` |
| POST | `/auth/logout` | yes | none | `204` (invalidates all of the user's tokens) |
| GET | `/auth/me` | yes | none | `200 { user }` |

Common errors: `VALIDATION_ERROR` 400, `EMAIL_TAKEN` / `USERNAME_TAKEN` 409,
`INVALID_CREDENTIALS` 401, `AUTH_REQUIRED` 401, `TOKEN_EXPIRED` 401,
`INVALID_TOKEN` 401, `SESSION_REVOKED` 401, `ACCOUNT_SUSPENDED` 403.

Password rules: 8-72 characters, at least one letter and one number.
Username rules: 3-20 characters, `a-z 0-9 _` (stored lowercase).

## Users

| Method | Path | Auth | Body | Success |
|---|---|---|---|---|
| GET | `/users/me` | yes | none | `200 { user }` |
| PATCH | `/users/me` | yes | `fullName?`, `phone?` (null clears) | `200 { user }` |

Unknown fields (for example `role`, `email`) are rejected with `VALIDATION_ERROR`.

## User object

```json
{ "id": "...", "email": "...", "username": "...", "fullName": "...",
  "phone": null, "role": "USER", "createdAt": "..." }
```

## System (not under /api/v1)

`GET /health` (liveness), `GET /ready` (readiness, checks the database).

## Wallet

All amounts are integer **paise** (₹1 = 100 paise). Money-changing requests require an
`Idempotency-Key` header (8-128 chars, a UUID is ideal). Retrying with the same key and body
returns the original response with `Idempotent-Replayed: true`; the same key with a different
body returns `422 IDEMPOTENCY_KEY_REUSED`. Failed operations are not remembered.

| Method | Path | Body / query | Success |
|---|---|---|---|
| GET | `/wallet` | | `200 { wallet: { availablePaise, lockedPaise, totalPaise, updatedAt } }` |
| POST | `/wallet/deposits` | `{ amountPaise }` (100 to 100,000,000) | `201 { wallet, transaction }` |
| POST | `/wallet/withdrawals` | `{ amountPaise }` | `201 { wallet, transaction }` |
| GET | `/wallet/transactions` | `?limit=20&cursor=<id>` | `200 { items: [...], nextCursor }` |

Transaction item: `{ id, transactionId, type, description, bucket (AVAILABLE|LOCKED),
direction, amountPaise, deltaPaise (+ up / - down), createdAt }`, newest first.

Errors: `IDEMPOTENCY_KEY_REQUIRED` / `IDEMPOTENCY_KEY_INVALID` 400,
`INSUFFICIENT_FUNDS` 422, `IDEMPOTENCY_KEY_REUSED` 422, `VALIDATION_ERROR` 400.

## Catalog (public, no login)

| Method | Path | Notes |
|---|---|---|
| GET | `/categories` | `{ items: [{ id, slug, name, description, maxResaleBps, isSeed }] }` |
| GET | `/instruments` | `?q=&category=<slug>&status=ACTIVE\|HALTED&limit=20&cursor=<id>` -> `{ items, nextCursor }` |
| GET | `/instruments/:id` | `{ instrument }` |

Instrument: `{ id, code, name, description, category, faceValuePaise, tickSizePaise, status, isSeed,
pricing: { multiplierBps, multiplierSource (CATEGORY|INSTRUMENT), minPricePaise, maxResalePricePaise },
supply: { totalUnits, listedUnits }, createdAt }`

**Price collar:** a limit order price must be a multiple of `tickSizePaise`, at least
`minPricePaise`, and at most `maxResalePricePaise` (= face value x multiplier, rounded down to
the tick). Violations return 422: `PRICE_ABOVE_COLLAR`, `PRICE_BELOW_MINIMUM`, `INVALID_PRICE_TICK`.

## Portfolio (login required)

| Method | Path | Notes |
|---|---|---|
| GET | `/portfolio` | `{ holdings: [{ instrument, ownedUnits, listedUnits, totalUnits, faceValueTotalPaise }], totals }` |
| GET | `/portfolio/units` | `?instrumentId=&status=OWNED\|LOCKED_ORDER\|LOCKED_AUCTION&limit&cursor` |

## Admin (ADMIN role)

| Method | Path | Body / notes |
|---|---|---|
| POST | `/admin/categories` | `{ slug, name, description?, maxResaleBps? }` (10000-50000, default 12000) |
| PATCH | `/admin/categories/:id` | any of `name, description, maxResaleBps` |
| POST | `/admin/instruments` | `{ code, name, description?, categoryId, faceValuePaise, tickSizePaise?, maxResaleBpsOverride? }` |
| PATCH | `/admin/instruments/:id` | any of `name, description, maxResaleBpsOverride` (null clears) |
| POST | `/admin/instruments/:id/grant-units` | `{ userId, quantity (1-1000) }` + `Idempotency-Key` header |
| POST | `/admin/markets/:id/halt` / `resume` | no body |
| GET | `/admin/users` | `?q=&role=&status=&limit&cursor` |
| PATCH | `/admin/users/:id/status` | `{ status: ACTIVE\|SUSPENDED }` (suspending ends their sessions) |
| GET | `/admin/audit-logs` | `?action=&entityType=&actorId=&limit&cursor` |
| GET | `/admin/ledger/integrity` | `{ ok, problems, stats }` (scans the whole ledger) |
| GET | `/admin/rejected-orders` | `?reasonCode=&instrumentId=&limit&cursor` |
| GET | `/analytics/rejections` | `?from=&to=` (ISO dates) -> counts by reason, instrument, day |

Admin errors: `CATEGORY_SLUG_TAKEN`, `INSTRUMENT_CODE_TAKEN` 409; `CATEGORY_NOT_FOUND`,
`INSTRUMENT_NOT_FOUND`, `USER_NOT_FOUND` 404; `CANNOT_MODIFY_SELF` 422.

## Orders (login required)

| Method | Path | Notes |
|---|---|---|
| POST | `/orders` | `Idempotency-Key` header required. Body below. `201 { order, trades }` |
| GET | `/orders/:id` | My order and every trade it has taken part in. 404 for other users' orders |

Body: `{ instrumentId, side: BUY|SELL, type: LIMIT|MARKET, quantity (1-1000), pricePaise (LIMIT only) }`.

Order: `{ id, instrumentId, side, type, pricePaise, quantity, filledQuantity, remainingQuantity,
status (ACCEPTED|OPEN|PARTIALLY_FILLED|FILLED|CANCELLED), cancelReason, sequence, createdAt, updatedAt }`.
Trade (relative to the order): `{ id, sequence, pricePaise, quantity, side, role (TAKER|MAKER), executedAt }`.

Rules: prices go through the collar (see Catalog); a BUY reserves `price x quantity` (a MARKET buy
reserves the collar cap per ticket and is refunded what it does not use); a SELL locks that many of
your free tickets. Trades execute at the **resting** order's price. MARKET orders never rest: the
unfilled part is cancelled (`UNFILLED_MARKET_REMAINDER`). A user is never matched with their own orders.
A replayed request (same key and body) returns the order's *current* state with `Idempotent-Replayed: true`.

Errors: `PRICE_ABOVE_COLLAR`, `PRICE_BELOW_MINIMUM`, `INVALID_PRICE_TICK`, `INSUFFICIENT_FUNDS`,
`INSUFFICIENT_UNITS`, `UNITS_UNAVAILABLE` (422/409); `MARKET_HALTED` 409; `MARKET_BUSY` 503;
`ORDER_PROCESSING_FAILED` 500 (nothing moved, safe to retry); `IDEMPOTENCY_KEY_REUSED` 422.

## Market data (public)

| Method | Path | Notes |
|---|---|---|
| GET | `/markets/summary` | `{ basis, items: [{ instrumentId, code, name, status, lastPricePaise, high24hPaise, low24hPaise, volume24hUnits, change24hBps }] }` |
| GET | `/markets/:id/book` | `?depth=10` (1-50). `{ status, epoch, seq, bids, asks, bestBid, bestAsk, spread, lastTradeSequence }`; levels are `{ price, quantity, orderCount }`, best first. See [Real-time API](realtime.md) |
| GET | `/markets/:id/depth` | `?levels=20`. `{ bids, asks }` with `{ price, quantity, cumulativeQuantity }`, best first, for the depth chart |
| GET | `/markets/:id/ticker` | last price, `open24hPaise`, `high24hPaise`, `low24hPaise`, `volume24hUnits`, `volume24hValuePaise`, `trades24h`, `change24hPaise`, `change24hBps`, best bid/ask, spread |
| GET | `/markets/:id/trades` | `?limit=30&cursor=<sequence>`. Anonymised recent trades, each labelled `source: REAL\|SIMULATED` |

Statistics (ticker, summary, volume) are computed from `REAL` trades only (`basis: "REAL_TRADES"`).
`change24hBps` is basis points (500 = +5.00%) between the first trade in the last 24h and the last trade.


### Cancelling an order

| Method | Path | Notes |
|---|---|---|
| DELETE | `/orders/:id` | `200 { order, trades }`. Buys get their unused reserve back; sells get their unsold tickets back. Cancelling an already-cancelled order is a no-op. `409 ORDER_NOT_CANCELLABLE` if it is already filled. Works on halted markets. `500 CANCEL_FAILED` means nothing changed |

## Admin: market tools

| Method | Path | Notes |
|---|---|---|
| GET | `/admin/markets/:id/invariants` | `{ ok, problems, stats }`: book vs database, locked tickets, trades, settlements |
| POST | `/admin/markets/:id/rebuild` | Discards the in-memory book, rebuilds it from the database, returns the same report |
| POST | `/admin/markets/:id/resume` | Now runs the invariants first; `409 MARKET_INCONSISTENT` (with `details.problems`) if they fail |

A market is **halted automatically** (audit action `MARKET_AUTO_HALTED`) if it fails verification at startup
or has 3 settlement/cancel failures within a minute.


### My orders and trades

| Method | Path | Notes |
|---|---|---|
| GET | `/orders` | `?view=open\|history\|all (default)&status=&instrumentId=&side=&limit=20&cursor=` → `{ items, nextCursor }`, newest first |
| GET | `/trades/mine` | `?side=BUY\|SELL&instrumentId=&limit=20&cursor=` → `{ items, nextCursor }`, newest first |

`view=open` = OPEN and PARTIALLY_FILLED; `view=history` = FILLED and CANCELLED. An order item is the order object plus
`instrument: { id, code, name }` and `filledValuePaise` (total traded value so far; average price = `filledValuePaise / filledQuantity`).

A trade item is seen from the caller's side: `{ id, instrumentId, instrument, sequence, side (mine), role (TAKER|MAKER), orderId (mine),
pricePaise, quantity, totalPaise, source (REAL|SIMULATED), executedAt }`. The counterparty is never revealed.

## Admin volume analytics

| Method | Path | Notes |
|---|---|---|
| GET | `/analytics/volume` | Admin only. `?from=&to=`. Totals, by day, and by market (REAL trades only) |
