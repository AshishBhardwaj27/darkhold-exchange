# The Darkhold Exchange

High-frequency secondary marketplace and order book for limited-edition festival passes, event tickets, and collectibles, with double-entry ledger settlement and price-collar enforcement.

## Documentation

- [REST API Reference](docs/api.md) — auth, wallet, catalog, orders, market data, and admin endpoints
- [Real-time API (Socket.IO)](docs/realtime.md) — socket authentication, rooms, events, book sync, and client quote synchronization
- Postman collections: `docs/postman/`

## Trading UI (Milestone 9)

### Pages & Navigation

- **Trading Dashboard (`/dashboard`)**: Two-column trading terminal with a market selector on the left, the active `MarketWorkspace` in the center/right, and `OrdersPanel` below. Selecting a market updates `?market=<id>`.
- **Marketplace (`/marketplace`)**: Catalog grid inside the authenticated app with debounced search (name or code), category filter, trading status filter (`ACTIVE` / `HALTED`), cursor pagination (`Load more`), and dedicated loading, empty, and retryable error states.
- **Market Detail Page (`/markets/:id`)**: Instrument overview showing category, demo badge, description, face value, effective resale cap and multiplier source, tick step, and listed/total unit supply, paired with a dedicated `MarketWorkspace` and single-market `OrdersPanel`.

### Real-time Market Workspace

- **Order Book (`OrderBook`)**: Level 2 price ladder showing asks (worst-to-best above the spread), live spread, and bids (best-to-worst below). Clicking any price level populates the Limit price input in the order form.
- **Market Depth Chart (`DepthChart`)**: Cumulative bid/ask step-area chart built from the synchronized order book.
- **Ticker Bar (`TickerBar`)**: Displays `Last price`, `24h change`, `24h high`, `24h low`, `24h volume` (computed from executed `REAL` trades), `Best bid / ask`, `Spread`, and a `Trading halted` badge when halted.
- **Recent Trades (`RecentTrades`)**: Live feed of anonymised market executions, prepending new trades deduplicated by sequence.

### Orders, Validation & Safe Retries

- **Limit & Market Orders (`OrderForm`)**:
  - Client-side and server-side validation for price collars, tick size increments, available wallet balance (Buy), and free owned tickets (Sell).
  - Real-time order preview: reserved amount or minimum proceeds for Limit orders, and worst-case collar reserve (`Reserved (at most)`) for Market buys.
  - Confirmation modal (`ConfirmDialog`) before submitting any order.
  - Market halts (`market:status` = `HALTED`) disable new order submission in the UI while still allowing open orders to be cancelled.
- **Safe Idempotent Retries**: Each confirmation generates a UUID `Idempotency-Key`. On ambiguous transport failures (`NETWORK_ERROR` or `TIMEOUT`), the confirmation dialog stays open and reuses the same key on retry so the server replays the original result (`Idempotent-Replayed: true`) without creating duplicate orders.
- **Open Orders & History (`OrdersPanel`)**: Cursor-paginated `Open orders` and `Order history` tabs (refreshing automatically on `order:update`), with confirmation-gated cancellation (`DELETE /orders/:id`) that releases unused funds or locked tickets.

### Real-time Connectivity & Synchronization

- **Socket.IO Auth & Status (`SocketContext`, `ConnectionBadge`)**: Connects with the user's JWT over WebSocket, displays connection status (`Live` / `Offline`), and surfaces private `notification` events (such as trade fills) as toast alerts.
- **Reconnection & Book Resync (`useMarketFeed`)**: Follows the sync algorithm in [Real-time API](docs/realtime.md). On initial load, reconnect, sequence gap, or epoch change, the client rejoins the market room (`market:join`), replays buffered `book:update`s, and reloads recent trades.
- **Live Ticker Quote Sync**: `useMarketFeed` derives `bestBidPaise`, `bestAskPaise`, and `spreadPaise` directly from the synchronized live book ladder on snapshots, non-trade `book:update`s (resting order placements/cancellations), and incoming `ticker:update`s. Missing bids or asks and unavailable spreads are displayed as `—`, while all 24h trade statistics are preserved.

## Local Setup & Demo Trading

### Prerequisites

- Node.js 22.12+ (tested with v24.19.0) and npm
- Docker (for the MongoDB single-node replica set required by transactions)

### Start Services

1. From the repository root, start MongoDB (replica set):

   ```bash
   docker compose up -d
   ```

2. Configure, seed, and start the backend (port `4000`):

   ```bash
   cd backend
   cp .env.example .env
   npm install
   npm run seed
   npm run dev
   ```

3. In a separate terminal from the repository root, configure and start the frontend (port `5173`, proxying `/api` and `/socket.io` to `http://localhost:4000`):

   ```bash
   cd frontend
   cp .env.example .env
   npm install
   npm run dev
   ```

4. Open `http://localhost:5173` in your browser.

### Demo Trading Accounts

`npm run seed` provisions fictional demo trader accounts (`demo.trader1@darkhold.local` through `demo.trader4@darkhold.local`, default password `DemoTrader#2027`) funded with ₹1,00,000.00 and seeded tickets. In development, `/login` also includes a one-click autofill button for `demo.trader1@darkhold.local`.

These accounts are intended for local development and demonstration only.

To test live two-party trading locally:

1. Open two isolated browser sessions (for example, a normal window and an incognito/separate profile window) at `http://localhost:5173/login`.
2. Sign in as `demo.trader1@darkhold.local` in Session 1 and `demo.trader2@darkhold.local` in Session 2.
3. Select a seeded market such as **Arena Cup Final 2027: Block B Ticket** (`ARENA-27-FINAL-B`, face value ₹2,000.00, 1.20x cap ₹2,400.00).
4. Place a Limit Sell order from a trader with available tickets.
5. Place a matching Buy order from the other trader.
6. Observe live order book, ticker, depth chart, wallet, recent trades, and notification updates across both sessions.
7. Cancel any remaining test orders after verification.

### Useful Verification Commands

Run each command from the repository root.

- Backend tests: `cd backend && npm test`
- Frontend tests: `cd frontend && npm test`
- Frontend production build: `cd frontend && npm run build`
- Exchange ledger/book invariants check: `cd backend && npm run verify-invariants`

## Milestone 9 Verification Status

- **Automated tests**:
  - Frontend: **97/97** tests passed across **17** files (including **55** new frontend tests introduced in Milestone 9)
  - Backend: **341/341** tests passed across **32** files
  - Combined: **438** automated tests passed
- **Build & security audits**:
  - Frontend production build (`npm run build`) succeeded
  - Both `backend` and `frontend` `npm audit` checks reported **0 vulnerabilities** during regression testing
- **End-to-end & integrity verification**:
  - Two-session browser verification passed, covering live order book synchronization, click-to-fill, limit and market order matching, private notifications, cancellation, resale collar rejection, Marketplace search and filters, loading/empty/error handling, backend restart reconnection and resynchronization, idempotent retry on simulated timeout, admin halt/resume UI enforcement, and live non-trade ticker quote synchronization.
  - Database invariant verification (`npm run verify-invariants`) passed (`ok: true`, `problems: []`).
  - Temporary test orders were cancelled or filled, and pre-existing orders were preserved.

## Known Limitations

- The Dashboard market list polls `GET /markets/summary` every 20 seconds rather than streaming summary updates for unselected markets.
- `DepthChart` renders the top 20 price levels per side from the synchronized book ladder.
- `OrdersPanel` (`Open orders` and `Order history`) is cursor-paginated (20 items per page with `Load more`).
- The client relies on server-provided sequence numbers and epochs for order book synchronization. Display synchronization does not control server-side settlement.
- The Vite production build emits a large JavaScript chunk size warning (`> 500 kB`).
- During backend downtime, if the Dashboard's 20-second summary poll fails, the workspace may temporarily display a `502` error state until the next successful poll or manual retry.
- A transient initial-load timeout on `/marketplace` was observed once during browser verification and recovered on retry.