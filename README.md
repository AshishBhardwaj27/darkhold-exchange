# The Darkhold Exchange

A secondary marketplace for limited-edition festival passes, event tickets and collectibles, built like a small stock
exchange: a **custom in-memory matching engine**, a **double-entry ledger**, **anti-scalping price collars**, **Dutch
auctions**, and a **live order book**.

![CI](https://github.com/AshishBhardwaj27/darkhold-exchange/actions/workflows/ci.yml/badge.svg)

> A portfolio project by Ashish Bhardwaj and Abhijeet Patel. Money and tickets are simulated. No real payments are made.

## Screenshots

<p align="center">
  <img src="docs/screenshots/dashboard.png" alt="Trading dashboard with live order book and depth chart" width="900">
</p>

| | |
|---|---|
| <img src="docs/screenshots/order-confirmation.png" alt="Order form with confirmation dialog"> | <img src="docs/screenshots/marketplace.png" alt="Marketplace"> |
| <img src="docs/screenshots/wallet.png" alt="Wallet"> | <img src="docs/screenshots/admin-pricing.png" alt="Admin: price collars"> |
| <img src="docs/screenshots/auctions.png" alt="Dutch auctions"> | |

## What it does

- **Trade like an exchange.** Limit and market orders, price-time priority (best price first, then first come first
  served), partial fills, cancellation, and self-trade prevention.
- **Fair resale prices.** Every item has a maximum resale price: face value × a multiplier, set per category or per item by
  an admin and enforced by the server on every order. Rejected attempts are recorded for analytics.
- **Dutch auctions.** A seller starts a falling-price auction. The first buyer to accept pays the price at that moment. Exactly one
  buyer can win (a per-auction queue plus an atomic claim), money moves through the same ledger, and everything updates live.
- **Money you can audit.** Integer paise (no floating point), a double-entry ledger where debits always equal credits,
  atomic settlement with MongoDB transactions, idempotency keys, and audit logs.
- **Live market.** Socket.IO rooms per market with order-book updates, executed trades, ticker and personal order
  notifications, plus a self-healing sync protocol.
- **Fails safely.** Orders in flight when a server crashes are cancelled and refunded on restart, order books are rebuilt
  from the database, and markets that fail consistency checks are halted automatically.
- **Full web app.** Landing page, sign-up and login, trading dashboard, marketplace, asset trading page, auctions, wallet,
  portfolio, order and transaction history, and an admin dashboard.
- **Measured performance.** A benchmark suite (engine, HTTP with k6, WebSockets, database, auctions) whose results are written
  to [PERFORMANCE.md](PERFORMANCE.md). It includes a traced investigation that found a missing-index problem: after the fix,
  20 concurrent order streams went from 32.4 to 156.6 orders/s (one Apple M1 laptop, with the load generator on the same
  machine; method and caveats in the file).

## Tech stack

| Area | Technology |
|---|---|
| Backend | Node.js, Express 5, MongoDB (replica set) with Mongoose, Socket.IO, Zod, JWT, bcryptjs, Pino, helmet, express-rate-limit |
| Frontend | React, Vite, Tailwind CSS, React Router, Axios, Recharts, socket.io-client |
| Testing | Vitest, Supertest, Testing Library |
| Load testing | k6, Node `perf_hooks`, worker threads |
| Infrastructure | Docker (MongoDB), GitHub Actions |

## Architecture

```mermaid
flowchart LR
  subgraph Browser
    UI["React app"]
  end
  subgraph API["Node.js process"]
    REST["Express routes and middleware"]
    SVC["Services"]
    Q["Per-market queue"]
    ENG["Matching engine (in memory)"]
    BUS["Event bus"]
    WS["Socket.IO"]
  end
  DB[("MongoDB replica set")]

  UI -->|REST| REST
  REST --> SVC
  SVC --> Q
  Q --> ENG
  ENG -->|trades| SVC
  SVC <-->|transactions| DB
  SVC -->|after commit| BUS
  BUS --> WS
  WS -->|live updates| UI
```

The matching engine is pure JavaScript with no database or web code. **MongoDB is the source of truth**: the in-memory
order books are a cache that can always be rebuilt from it. More detail: [docs/architecture.md](docs/architecture.md).

## Quick start

**You need:** Node.js 20 or newer (22 recommended), Docker, and Git.

```bash
git clone https://github.com/AshishBhardwaj27/darkhold-exchange.git
cd darkhold-exchange

# 1. MongoDB as a single-node replica set (transactions need a replica set). Wait about 15 seconds.
docker compose up -d

# 2. Backend
cd backend
cp .env.example .env            # then put a real secret in JWT_SECRET:  openssl rand -hex 48
npm install
npm run seed                    # demo markets, demo traders and demo funds (clearly labelled "Demo")
npm run create-admin -- --email admin@example.com --username admin --fullName "Site Admin" --password 'ChangeMe123'
npm run dev                     # API and WebSockets on http://localhost:4000

# 3. Frontend (a second terminal, from the repository root)
cd frontend
npm install
npm run dev                     # the app on http://localhost:5173
```

**Demo accounts** (created by the seed script, development only): `demo.trader1@darkhold.local` to
`demo.trader4@darkhold.local`, password `DemoTrader#2027`. The admin is the account you created above.

## A two-minute demo

1. Sign in as `demo.trader1` in one window and `demo.trader2` in a private window. Open **Dashboard** in both and pick the
   same market.
2. Trader 1 sells 2 tickets at ₹2,300. Both windows show the new offer in the order book instantly.
3. Try a price above the cap. The server refuses it and explains the limit.
4. Trader 2 clicks the ₹2,300 price, buys 1, and confirms. A trade appears, both traders get a notification, and both
   wallets and portfolios change.
5. As admin, change the category multiplier and watch the price cap change. Halt the market and watch trading stop live.
6. Run the **ledger check** in the admin overview: debits equal credits.
7. Open **Auctions** in both windows. Trader 1 starts an auction with a 10 second interval, trader 2 sees it appear and its
   price fall, and buys it. Both get a notification and the card shows **Sold**.

## Testing

```bash
cd backend  && npm test     # unit, integration, concurrency, stress and failure tests (needs the MongoDB container running)
cd frontend && npm test     # component, hook and utility tests
```
The backend tests include random workloads that check every invariant (no ticket sold twice, no money created, the book
always matches the database), failure injection, simulated restarts, and races for the same auction. They run against a
separate `darkhold_test` database.

## Benchmarking

See [docs/benchmarking.md](docs/benchmarking.md) for how to run the benchmarks and [PERFORMANCE.md](PERFORMANCE.md) for
the measured results, the hardware they were measured on, and what was learned from them.

## Documentation

| Document | Contents |
|---|---|
| [docs/architecture.md](docs/architecture.md) | Components, order lifecycle, concurrency, failure handling, security |
| [docs/matching-engine.md](docs/matching-engine.md) | Data structures, rules, complexity, invariants |
| [docs/database.md](docs/database.md) | Collections, indexes, ER diagram, ledger |
| [docs/api.md](docs/api.md) | Every REST endpoint and error code |
| [docs/realtime.md](docs/realtime.md) | WebSocket events and the order-book sync algorithm |
| [docs/auctions.md](docs/auctions.md) | Dutch auction rules, concurrency, API and page |
| [docs/benchmarking.md](docs/benchmarking.md) | Benchmark method and commands |
| [docs/scaling.md](docs/scaling.md) | Where it stands, what limits it, and a design for scaling out (not built) |
| [docs/performance-backlog.md](docs/performance-backlog.md) | Performance follow-ups and what was decided not to do |
| [docs/interview-guide.md](docs/interview-guide.md) | Talking points and likely questions |

## Project structure

```
darkhold-exchange/
├── docker-compose.yml        MongoDB replica set
├── PERFORMANCE.md            measured results (generated from backend/benchmarks/results)
├── docs/                     documentation and screenshots
├── backend/
│   ├── src/modules/          auth, users, wallet, ledger, assets, orders, auctions, matching-engine,
│   │                         market-data, websocket, analytics, admin, audit, idempotency, metrics
│   ├── tests/                unit, integration, stress
│   ├── benchmarks/           benchmark suite (not shipped with the server)
│   └── scripts/              seed, create-admin, verify-invariants, sync-indexes
└── frontend/src/             pages, components, hooks, context, api
```

## Key design decisions

- **A custom matching engine, kept pure.** No web or database code inside it, so it can be tested, benchmarked and
  reasoned about alone. A test enforces its isolation and its determinism.
- **The database is the truth.** Orders, trades and the ledger are written in MongoDB transactions. The in-memory books are
  rebuilt from the database on restart and after any failure.
- **One order at a time per market.** A per-market queue serialises processing, so matching never interleaves with itself.
  Different markets run in parallel.
- **Integer paise everywhere.** The collar multiplier is stored in basis points (12000 = 1.20×) and computed with exact
  integer arithmetic.
- **Instruments vs. tickets.** A market is a fungible instrument ("Arena Cup, Block B"); every ticket is a unique unit
  with a serial number and one owner. Selling locks specific tickets, so a ticket can never be sold twice.
- **Events only after commit.** Clients never see a trade that later rolls back. A sequence number and an epoch let them
  detect gaps and resynchronise.
- **Idempotency.** Money-moving requests carry a key, and a retry after a network failure cannot happen twice.
- **Auctions use a claim, not a lock.** Buying an auction is one conditional update (`ACTIVE` to `SOLD`) in the same transaction
  as the payment, so exactly one buyer can win even across several server processes.
- **Measure before scaling.** The first load tests showed a ceiling that looked like an architecture limit. A traced run and a
  query plan showed it was two lookups scanning every ticket; fixing the index gave the large gain, and the multi-process
  design was written down instead of built ([docs/scaling.md](docs/scaling.md)).

## Known limitations

- Money and tickets are simulated, and there is no real payment gateway.
- One API process: the in-memory order books are owned by a single Node.js process. Running several processes needs each
  market assigned to exactly one of them (designed, not built, because no measurement shows a need yet:
  [docs/scaling.md](docs/scaling.md)).
- MongoDB runs as a single-node replica set, which gives transaction semantics but no high availability.
- The access token is kept in `localStorage`; a refresh token in an httpOnly cookie would be safer.
- No email verification or password reset. Notifications are live only, not stored.
- Lowering a collar does not cancel orders already waiting above the new cap.
- Auctions can be cancelled by an admin through the API only (there is no admin screen for auctions), and the seed script does not
  create demo auctions.
- There is no per-seller cap on active auctions, so one user can lock many of their own tickets in auctions at once.
- Benchmarks run the load generator, API and database on one machine, so they do not describe separate-machine capacity.
  Several sections of [PERFORMANCE.md](PERFORMANCE.md) were measured before the index fix and are labelled as such.
- Auction WebSocket fan-out and a mixed orders-plus-auctions load were not benchmarked.

## Roadmap

Designed but not built, because the measurements show no need for them yet: multi-process market ownership and Redis Streams
(see [docs/scaling.md](docs/scaling.md)). Performance follow-ups and what was decided against:
[docs/performance-backlog.md](docs/performance-backlog.md). Smaller ideas: price-history charts, a notification inbox,
refresh-token sessions, an admin screen for auctions, end-to-end browser tests.

## Working on it together

Work on feature branches and merge through pull requests: `git switch -c feature/<name>`, push, open a PR, review each
other's changes.

## License

MIT. See [LICENSE](LICENSE).