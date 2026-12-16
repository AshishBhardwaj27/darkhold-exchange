# The matching engine

Location: `backend/src/modules/matching-engine/`. It has no web, database, clock or random-number code, and tests enforce
both its isolation (it imports only its own files) and its determinism.

## Rules

- **Price priority:** the best price matches first (highest bid, lowest ask).
- **Time priority:** at the same price, the earliest order matches first.
- **Trade price:** the *resting* order's price. A buyer willing to pay ₹2,400 who meets an ask of ₹2,300 pays ₹2,300.
- **Order types:** limit orders rest in the book if not fully filled. Market orders take what is available and cancel the
  rest (they never rest).
- **Partial fills:** an order that is partly filled keeps its place in the queue.
- **Self-trade prevention:** if matching would hit the same user's resting order, matching stops and the incoming remainder
  is cancelled.
- **Prices and quantities** are validated integers (paise), and overflow of `price × quantity` is rejected.

## Data structures

| Structure | Used for | Cost |
|---|---|---|
| `Map<orderId, order>` | Lookup for cancel and duplicate detection | O(1) |
| `Map<price, PriceLevel>` | Find a price level | O(1) |
| Doubly linked list per price level | FIFO queue that supports removing from the middle | O(1) add, pop and remove |
| Cached total quantity per level | Level 2 order book display | O(1) |
| Sorted array of prices, best price last | Price priority | O(log L) search, O(L) insert, O(1) best price |

L is the number of *distinct price levels* on a side, which stays small. An alternative price index (a binary heap with lazy
deletion) is kept in `backend/benchmarks/lib/` and benchmarked against the sorted array. The benchmark first checks that both
produce identical trades and final books. Results are in [PERFORMANCE.md](../PERFORMANCE.md).

## Interface

```js
const book = new OrderBook('instrument-id');
book.submit(order);        // -> { order, trades, orderUpdates, bookChanges }
book.cancel(orderId);      // -> { order, orderUpdates, bookChanges }
book.loadResting(order);   // recovery: insert without matching
book.snapshot(depth);      // aggregated bids and asks, best bid/ask, spread
book.checkInvariants();    // -> list of problems (empty means consistent)
```
Everything returned is plain data (copies), so callers cannot damage the book.
`bookChanges` are absolute level values: `{ side, price, quantity, orderCount }`, where quantity 0 means the level is gone.

## Why it is trustworthy

- `checkInvariants()` verifies sorted prices, no empty levels, level totals equal the sum of their orders, linked-list
  integrity, every active order in the lookup map, no completed order still active, and no crossed book.
- Random workloads of thousands of operations run through it in tests, with the invariants checked as they go, and a
  rebuilt book must behave identically to the original.
- Because it is deterministic, replaying the same orders always gives the same trades.

## How it fits the system

The engine decides *who trades with whom, at what price*. It does not move money or tickets. The orders service does that
in a database transaction using the engine's result, and rebuilds the book from stored orders (ordered by arrival number)
whenever needed. See [architecture.md](architecture.md).