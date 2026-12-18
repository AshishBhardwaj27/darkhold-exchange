# Database design

MongoDB 7 as a single-node replica set (required for transactions). Models are defined with Mongoose.

```mermaid
erDiagram
  USER ||--|| WALLET : has
  USER ||--o{ ORDER : places
  USER ||--o{ ASSET_UNIT : owns
  CATEGORY ||--o{ INSTRUMENT : groups
  INSTRUMENT ||--o{ ASSET_UNIT : "is minted as"
  INSTRUMENT ||--o{ ORDER : "is traded in"
  INSTRUMENT ||--o{ TRADE : "is traded in"
  ORDER ||--o{ TRADE : "takes part in"
  TRADE ||--|| LEDGER_TRANSACTION : "is settled by"
  LEDGER_TRANSACTION ||--|{ LEDGER_ENTRY : contains
  USER ||--o{ AUDIT_LOG : performs
```

## Collections

| Collection | Key fields | Notable indexes |
|---|---|---|
| `users` | email, username, passwordHash (never returned), role, status, tokenVersion | unique email, unique username |
| `wallets` | userId, availablePaise, lockedPaise | unique userId |
| `categories` | slug, name, maxResaleBps (collar multiplier) | unique slug |
| `instruments` | code, name, categoryId, faceValuePaise, tickSizePaise, maxResaleBpsOverride, status, serialCounter | unique code |
| `asset_units` | instrumentId, serialNumber, ownerId, status (OWNED, LOCKED_ORDER, LOCKED_AUCTION), lockedByOrderId | unique serialNumber; (ownerId, instrumentId, status, _id); partial index on lockedByOrderId |
| `orders` | userId, instrumentId, side, type, pricePaise, quantity, filledQuantity, status, cancelReason, sequence, reservePricePaise | unique (instrumentId, sequence); (instrumentId, status, sequence); (userId, _id) |
| `trades` | instrumentId, sequence, pricePaise, quantity, buy/sell order and user ids, unitIds, ledgerTxnId, source (REAL or SIMULATED) | unique (instrumentId, sequence); unique ledgerTxnId; (instrumentId, _id); (buyerId, _id); (sellerId, _id); buyOrderId; sellOrderId; (instrumentId, source, executedAt) |
| `ledger_transactions` | type, uniqueRef, actorId | **unique uniqueRef** (a financial operation can happen once) |
| `ledger_entries` | transactionId, account, direction (DEBIT or CREDIT), amountPaise | (account, _id); (transactionId) |
| `idempotency_keys` | userId, key, route, requestHash, response | unique (userId, key); expires after 24 hours |
| `audit_logs` | actorId, action, entityType, entityId, meta, ip, requestId | (entityType, entityId); (actorId, _id) |
| `rejected_orders` | userId, instrumentId, reasonCode, message, attempted price and quantity | (reasonCode, createdAt); (instrumentId, createdAt) |

## Money and the ledger

- Every amount is an integer number of paise. Models validate integers, and maths that could overflow is checked.
- **Accounts** are strings: `USER:<id>:AVAILABLE`, `USER:<id>:LOCKED`, `EXTERNAL:BANK` (the simulated outside world).
- Every operation is one ledger transaction whose entries are balanced pairs of debit and credit:

| Operation | Debit | Credit |
|---|---|---|
| Deposit | EXTERNAL:BANK | user AVAILABLE |
| Withdrawal | user AVAILABLE | EXTERNAL:BANK |
| Reserve for a buy order | user AVAILABLE | user LOCKED |
| Release | user LOCKED | user AVAILABLE |
| Trade settlement | buyer LOCKED | seller AVAILABLE (and the buyer's price improvement back to the buyer's AVAILABLE) |

- Ledger documents are immutable. `uniqueRef` (for example `settle:<tradeId>`) makes duplicate settlement impossible.
- Wallet balances are a cache updated in the same transaction by guarded updates (never below zero). `verifyLedgerIntegrity()`
  recomputes everything from the ledger and checks: total debits equal total credits, every transaction balances, every
  wallet equals its ledger accounts, and user balances equal net deposits.

## Orders and tickets

- `sequence` is a per-market arrival number. Rebuilding a book replays active orders in `sequence` order, which restores
  first-come-first-served exactly.
- A sell order locks specific tickets (`LOCKED_ORDER`, `lockedByOrderId`). Trades move them by guarded updates, so a ticket
  has one owner at all times and cannot be sold twice.
- Orders pass through `ACCEPTED` (money or tickets held, waiting for the engine), `OPEN`, `PARTIALLY_FILLED`, `FILLED` or `CANCELLED`.

## Transactions and isolation

Reads and writes that must agree run in a MongoDB transaction (snapshot isolation, majority write concern). On a write
conflict the driver reruns the transaction, which is why transaction code has no side effects other than database writes.
Real-time events are emitted only after commit.