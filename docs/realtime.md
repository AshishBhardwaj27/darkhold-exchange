# Real-time API (Socket.IO)

Connect to the same host and port as the REST API.

```js
import { io } from 'socket.io-client';
const socket = io('http://localhost:4000', { auth: { token } }); // token optional (omit it to watch anonymously)
```

- No token: public market data only. A token that is present but invalid/revoked is refused (`connect_error`, `err.data.code`).
- With a token you also receive private events. Logging out or being suspended disconnects you.

## Client to server (all with an acknowledgement)

| Event | Payload | Reply |
|---|---|---|
| `market:join` | `{ instrumentId }` | `{ ok: true, book, ticker }` or `{ ok: false, error: { code, message } }` |
| `market:leave` | `{ instrumentId }` | `{ ok: true }` |

Limits: 10 markets per socket, 30 events per 10 seconds. Error codes: `VALIDATION_ERROR`, `INSTRUMENT_NOT_FOUND`,
`TOO_MANY_MARKETS`, `RATE_LIMITED`.

Market join and leave operations are serialized per socket to enforce subscription limits during concurrent requests. Different sockets operate independently.

## Server to client

| Event | Who gets it | Payload |
|---|---|---|
| `book:update` | the market's room | `{ instrumentId, epoch, seq, changes: [{ side, price, quantity, orderCount }] }` |
| `trade:executed` | the market's room | `{ instrumentId, trades: [{ id, sequence, pricePaise, quantity, takerSide, executedAt, source }] }` |
| `ticker:update` | the market's room (throttled) | same as `GET /markets/:id/ticker` |
| `market:status` | the market's room | `{ instrumentId, status }` |
| `order:update` | you only | `{ order }` (same fields as the REST order, without timestamps) |
| `notification` | you only | `{ type, title, message, data, createdAt }` |

Prices in `book:update` and the book snapshot are paise under the key `price`. Everything is only sent AFTER the
database has committed.

## Keeping an order book in sync (the algorithm)

A snapshot is `{ epoch, seq, bids, asks, ... }`. Updates carry the same `epoch` and an increasing `seq`.

1. Connect. Start buffering `book:update` events.
2. Emit `market:join`. In the reply, take `book` as the snapshot.
3. Drop buffered updates whose `epoch` differs from the snapshot's or whose `seq <= snapshot.seq`. Apply the rest in order.
4. For every later update: if `epoch` differs, or `seq !== lastSeq + 1`, you missed something: call `market:join`
   again (or `GET /markets/:id/book`) and start over from step 2.
5. Applying an update: for each change, if `quantity === 0` remove that price level, otherwise set it to
   `{ quantity, orderCount }`. Changes are absolute, so applying one twice is harmless.
6. On every (re)connect, join your markets again. The server forgets rooms when a connection drops.

## Client quote synchronization

`ticker:update` is emitted (throttled) when trades execute, not on resting-order placements or cancellations that do not match. To prevent stale quotes, the frontend derives `bestBidPaise`, `bestAskPaise`, and `spreadPaise` directly from the synchronized book ladder on initial/reconnect snapshots, every `book:update`, and incoming `ticker:update` events (using `null` for a missing bid or ask, and `null` for the spread when either side is empty), while preserving all server-computed trade statistics (`lastPricePaise`, 24h high/low/volume/change).


## Auctions

Join the shared room, **then** fetch `GET /auctions?status=ACTIVE`. Events are state changes, applied by auction id, so
anything that happens between the join and the fetch is not lost.

| Client sends | Reply |
|---|---|
| `auctions:join` (no payload) | `{ ok: true, serverTime }`. Joining twice is harmless |
| `auctions:leave` | `{ ok: true }` |

| Server event | Room | Payload |
|---|---|---|
| `auction:created` | `auctions` | `{ auction }` (the public auction, with `instrument`) |
| `auction:closed` | `auctions` | `{ auction }` with `status` SOLD, EXPIRED or CANCELLED |
| `notification` | `user:<id>` | Private. Types: `AUCTION_SOLD` and `AUCTION_PURCHASED` (a sale), `AUCTION_EXPIRED` (seller), `AUCTION_CANCELLED` (seller, only when an admin cancelled) |

The current price is **not** pushed. Compute it from `startPricePaise`, `decrementPaise`, `intervalSeconds` and the auction's
`startsAt`, using the server clock: take `serverTime` from any REST response, remember `serverTime - Date.now()`, and
apply that offset. Events are published only after the database commit, and never when a request is an idempotent replay.
Public auction events never contain user ids.