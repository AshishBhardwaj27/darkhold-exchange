# Interview guide

## The 60-second pitch

"I built a secondary marketplace for festival tickets that works like a small stock exchange. Users place limit and market
orders, and a custom matching engine I wrote matches them by price then time. The engine is pure JavaScript, and I kept all
the money logic around it: a double-entry ledger, integer paise, MongoDB transactions, and idempotency keys. Resale prices
are capped by an admin-configurable multiplier on face value, enforced on the server. The live order book is pushed over
WebSockets, with a sequence-number protocol so clients can detect gaps and resync. I tested it with random concurrent
workloads that check invariants like 'no ticket is sold twice', and I benchmarked it with a seeded, reproducible suite."

## A five-minute demo

1. Two windows, two traders, the same market (live updates).
2. Try a price above the cap (the server's explanation).
3. A trade: price improvement, both wallets, both notifications.
4. Admin: change a multiplier, halt a market, run the ledger check.
5. Open `docs/architecture.md` and trace the order lifecycle diagram.

## Questions you should be ready for

**Why a custom in-memory matching engine instead of queries on MongoDB?**
Matching needs the best price and first-in-line order thousands of times per second. In memory that is O(1) or O(log n)
with no I/O. MongoDB stays the source of truth: the book is rebuilt from it whenever needed.

**What data structures, and why?**
A map from order id to order (cancel in O(1)), a map from price to level, a doubly linked list per level (FIFO with O(1)
removal from the middle), and a sorted array of prices with the best price last (O(1) best price, O(log L) search, and L is
small). I also built a heap alternative, proved it equivalent, and benchmarked both.

**How do you prevent a ticket being sold twice?**
Selling locks specific tickets with a guarded update ("only if still owned and free"). Trades transfer them with another
guarded update inside the settlement transaction. A per-market queue serialises orders, and an invariant checker verifies
that no ticket was ever sold by a non-owner.

**What if the server crashes mid-order?**
Orders happen in two transactions with the in-memory match between them. If the process dies in between, the order is
left `ACCEPTED`. On restart, such orders are cancelled and refunded, and every book is rebuilt from the database and
verified. Anything inconsistent is halted instead of traded.

**Why integer paise?**
Floating point cannot represent most decimals exactly, which is unacceptable for money. Even the collar multiplier is stored
in basis points and computed with exact integer arithmetic.

**What does the double-entry ledger give you?**
Every money movement is balanced debit and credit entries, so money can neither appear nor vanish, and I can recompute
every balance from the ledger and compare. A unique reference per settlement makes double-settlement impossible.

**Explain idempotency.**
Networks retry. The client sends a key with each money-moving request. The server stores the key with the result in the same
transaction as the work. A retry returns the original result, and the same key with different data is rejected. On the
frontend, a network error keeps the confirmation open and reuses the same key.

**How do transactions and concurrency work here?**
Snapshot isolation with conflict retries, so transaction code only does database writes. Wallets use atomic conditional
updates (the filter is the overdraft protection). Matching for one market runs through a queue so awaits cannot interleave two orders.

**How do clients keep a live order book correct?**
Events are published only after commit. The book has an epoch and a sequence number. A client joins the room, takes a
snapshot, applies buffered updates newer than it, and resyncs if it sees a gap or a new epoch. Updates are absolute, so
duplicates are harmless.

**How would you scale it?**
Today one process owns all books, so it scales up. To scale out I would assign each market to exactly one process,
put a durable queue (Redis Streams with consumer groups) in front, and replace the in-process event bus with a shared one.
Redis does not remove the need for single ownership per market.

**What would you do differently?**
Refresh tokens in httpOnly cookies, a notification inbox, price history, OpenAPI generated from the Zod schemas, and
browser end-to-end tests.

**How do you know the performance numbers are honest?**
Seeded, hashed workloads, warm-ups discarded, repeated runs with the spread shown, each scenario on a fresh database and
server, and a report generator that only prints numbers read from saved result files.

## Numbers to quote (only after you have run the benchmarks)

Use the resume template at the bottom of [PERFORMANCE.md](../PERFORMANCE.md). Always say which scenario and machine a
number comes from, prefer medians to best runs, and never present the engine-only rate as the system's capacity.