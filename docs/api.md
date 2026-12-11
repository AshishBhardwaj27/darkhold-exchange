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