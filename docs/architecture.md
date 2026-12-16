# Architecture

## Overview

The Darkhold Exchange is a modular monolith: one Node.js process serving REST and WebSockets, one MongoDB replica set, and
a React single-page app.

```mermaid
flowchart LR
  subgraph Browser
    UI["React app"]
  end
  subgraph API["Node.js process"]
    MW["Middleware: helmet, CORS, rate limit, auth, validation"]
    CTRL["Controllers (thin)"]
    SVC["Services (business logic)"]
    Q["Per-market queue"]
    ENG["Matching engine"]
    BUS["Event bus"]
    WS["Socket.IO rooms"]
  end
  DB[("MongoDB")]

  UI -->|REST + JSON| MW
  MW --> CTRL
  CTRL --> SVC
  SVC --> Q
  Q --> ENG
  SVC <-->|transactions| DB
  SVC -->|after commit| BUS
  BUS --> WS
  WS -->|events| UI
```

## Modules

| Module | Responsibility |
|---|---|
| `auth`, `users` | Registration, login, JWT sessions (with server-side logout), profiles, roles |
| `wallet`, `ledger` | Balances, deposits and withdrawals, the double-entry ledger and its integrity checks |
| `idempotency`, `audit` | Safe retries for money-moving requests; audit records written inside the same transaction |
| `assets` | Categories, instruments, tickets, the price collar, minting tickets |
| `orders` | The order pipeline, settlement, cancellation, history, recovery, invariants |
| `matching-engine` | The pure order book and matching logic |
| `market-data`, `websocket` | Order book, depth, ticker and trade feeds; Socket.IO rooms and the event bus |
| `analytics`, `admin` | Volume and rejection statistics; admin operations |

Controllers only translate HTTP to service calls. Business rules live in services. Errors are thrown as typed
errors and turned into one JSON shape by a central handler.

## Placing an order

```mermaid
sequenceDiagram
  participant C as Client
  participant A as API
  participant Q as Market queue
  participant E as Engine in memory
  participant D as MongoDB
  participant S as Sockets

  C->>A: POST /orders with Idempotency-Key
  A->>A: authenticate, validate, check the key
  A->>Q: wait for this market's turn
  Q->>D: Transaction A: collar check, reserve funds or lock tickets, save order as ACCEPTED
  Q->>E: submit the order
  E-->>Q: trades and book changes
  Q->>D: Transaction B: move tickets, settle the ledger, save trades, update orders
  Q->>S: publish events (only after the commit)
  S-->>C: book:update, trade:executed, order:update
  A-->>C: 201 with the order and its trades
```

- **Transaction A** holds whatever the order needs: a buy reserves `price × quantity` (a market buy reserves the collar cap,
  and is refunded what it does not use), a sell locks specific tickets.
- **The engine** is synchronous and instant. It returns plain data describing trades and book changes.
- **Transaction B** applies the result atomically. Every order update is *conditional on the previous state*, so if the
  database and the engine ever disagree, the transaction fails instead of corrupting data.

## Concurrency

- **Per-market queue.** Node's event loop makes the matching step itself atomic, but each `await` on the database would
  let two orders for one market interleave. The queue runs one order per market end to end, in arrival order.
- **Atomic conditional updates.** Wallet and ticket changes are single updates with a guard in the filter (for example,
  "only if available ≥ amount"), so two racing requests cannot both succeed.
- **Transactions.** MongoDB transactions use snapshot isolation. A conflict raises a transient error and the driver reruns
  the transaction, so transaction code contains no side effects other than database writes.
- **Unique indexes** are the last line of defence: one ledger entry per settlement reference, one trade number per market.

## Money

All amounts are integer paise. Every movement is a ledger transaction of balanced debit and credit entries between named
accounts (`USER:<id>:AVAILABLE`, `USER:<id>:LOCKED`, `EXTERNAL:BANK`). Wallet balances are a cache of the ledger, and the
integrity check recomputes them. See [database.md](database.md).

## Failure handling

| Failure | What happens |
|---|---|
| Settlement transaction fails | The in-memory book is discarded, the order is cancelled and refunded, the client gets a clear error, and the book is rebuilt on next use |
| Cancel transaction fails | The book is rebuilt from the database and nothing changes |
| Three failures in a minute on one market | The market is halted automatically and the event is audited |
| Server crash between the two transactions | On restart, orders still `ACCEPTED` are cancelled and refunded |
| Restart | Every market with unfinished business is rebuilt from the database and verified. A market that fails verification is halted |
| Halted market | Resuming is refused until the consistency checks pass |

The invariants checked are: no negative or completed order is active, the book equals the database, locked tickets belong
exactly to active sell orders, locked money equals active buy reserves, every trade has a settlement, and no ticket was ever
sold by a non-owner.

## Real-time design

Events are published only after the database commit. Each market's book has an `epoch` (changes when it is rebuilt) and a
`seq` (counts changes). Updates are absolute, so applying one twice is harmless, and a client that sees a skipped number
or a new epoch fetches a fresh snapshot. Full protocol: [realtime.md](realtime.md).

## Security model

| Concern | Measure |
|---|---|
| Passwords | bcrypt with a configurable cost, a 72-byte limit enforced, and equal-time responses for unknown users |
| Sessions | Short-lived JWT, algorithm pinned, role and status read from the database on each request, logout invalidates every token |
| Input | Strict Zod schemas on every endpoint. Unknown fields are rejected, which stops mass assignment and operator injection |
| Access | Role checks on the server for every admin route. The UI only hides links |
| Abuse | Rate limits (stricter on login and registration), body size limit, per-socket event limits |
| Browsers | helmet headers, CORS limited to configured origins |
| Money | Server-side validation of prices, ownership and balances. The client is never trusted for these |
| Traceability | Request ids on every response, audit logs for financial and admin actions |

## Scaling limits

The order books live in one process's memory, so the system scales **up** (one fast process per machine), not **out**,
until markets are partitioned so that each market has exactly one owning process, with a durable queue in front (Redis
Streams is the planned approach). The event bus is also in-process, so sockets on other processes would not hear about
trades. See [PERFORMANCE.md](../PERFORMANCE.md) for measured limits.

## Testing strategy

- **Unit tests** for the engine (including 20,000-operation random runs checking invariants), money maths, pricing, queues.
- **Integration tests** against a real MongoDB replica set: every endpoint, concurrency races (double-sell, double-spend,
  duplicate requests), failure injection, restart recovery, and an end-to-end lifecycle test.
- **Whole-exchange stress tests** with random concurrent orders, cancels and restarts, checking all invariants after
  every wave.
- **Frontend tests** for hooks (including the live order-book sync), forms, dialogs and guarded routes.