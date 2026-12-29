# Bank System Backend

A double-entry banking API built with Node.js, Express 5, MongoDB (Mongoose), JWT and Nodemailer.
Balances are never stored; they are calculated from an append-only, hash-chained ledger.
Suspicious transfers are held for review, and mistakes are corrected with reversals.

## Setup

Requires Node 22 and a MongoDB **replica set** (transactions do not work on a standalone server).
MongoDB Atlas already is one. Locally:

```bash
mongod --replSet rs0 --dbpath ./data
mongosh --eval "rs.initiate()"     # once
```

```bash
npm install
npm run dev      # or npm start, serves http://localhost:3000
```

Create a `.env` file:

| Variable | Purpose |
|---|---|
| `MONGO_URL` | e.g. `mongodb://127.0.0.1:27017/bank?replicaSet=rs0` |
| `JWT_SECRET` | long random string that signs tokens |
| `LEDGER_SECRET` | long random string that keys the ledger hashes. Required. Never change it: old entries would fail verification |
| `FRAUD_LARGE_AMOUNT` | hold transfers of at least this many paise (default 10000000, ₹1,00,000) |
| `FRAUD_NEW_PAYEE_AMOUNT` | same, for a first payment to an account (default 2000000, ₹20,000) |
| `FRAUD_MAX_PER_HOUR` | hold once an account made this many transfers in an hour (default 10) |
| `EMAIL_USER`, `CLIENT_ID`, `CLIENT_SECRET`, `REFRESH_TOKEN` | Gmail OAuth2 |
| `AUTH_RATE_LIMIT` | register + login attempts per IP per 15 minutes (default 10) |
| `API_RATE_LIMIT` | all requests per IP per minute (default 100) |
| `TRUST_PROXY` | number of reverse proxies in front of the app, e.g. `1` |

Rate limit counts are held in memory, per server process.

### System user

The system user is the source of initial funds. It cannot be created through the API.
Register a normal user, then:

```bash
mongosh "$MONGO_URL" --eval 'db.users.updateOne({email:"admin@example.com"},{$set:{systemUser:true}})'
```

Log in as that user and call `POST /api/accounts` once to give it an account.

## Tests

```bash
TEST_MONGO_URL="mongodb://127.0.0.1:27017/?replicaSet=rs0" npm test
```

Each test file uses its own temporary database and drops it afterwards. Email is stubbed.

## API

Send JSON. Authenticate with `Authorization: Bearer <token>` or the `token` cookie set at login.
Tokens last 3 days. **All amounts are integer paise** (₹1 = `100`).
Errors are `{ "message": "..." }`.

| Method and path | Body / query | Success |
|---|---|---|
| `POST /api/auth/register` | `email`, `name`, `password` (6+ characters) | 201 `user`, `token` |
| `POST /api/auth/login` | `email`, `password` | 200 `user`, `token` |
| `POST /api/auth/logout` | | 200, token stops working |
| `POST /api/accounts` | | 201 `account` |
| `GET /api/accounts` | | 200 `accounts` |
| `GET /api/accounts/:id/balance` | | 200 `balance`, `held`, `available`, `currency` |
| `GET /api/accounts/:id/transactions` | `page` (1), `limit` (20, max 100) | 200, newest first |
| `GET /api/accounts/:id/statement` | `month=YYYY-MM` | 200 |
| `POST /api/transactions` | `fromAccount`, `toAccount`, `amount`, `idempotencyKey` | 201 `transaction` |
| `POST /api/transactions/system/initial-funds` | `toAccount`, `amount`, `idempotencyKey` | 201, system user only |
| `GET /api/transactions/held` | | 200, system user only, oldest 100 |
| `POST /api/transactions/:id/approve` | | 200, system user only |
| `POST /api/transactions/:id/reject` | | 200, system user only |
| `POST /api/transactions/:id/reverse` | `reason` | 201, system user only |
| `GET /api/ledger/reconciliation` | | 200 report, system user only |

### Transfers

```bash
curl -X POST http://localhost:3000/api/transactions \
  -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" \
  -d '{"fromAccount":"<id>","toAccount":"<id>","amount":2500,"idempotencyKey":"<uuid>"}'
```

Generate one `idempotencyKey` (1 to 128 characters) per intended payment and reuse it when retrying.
A repeat of a successful request returns **200** with the original transaction.
A failed request saves nothing, so its key can be used again.

### Held transfers

A held transfer returns **202** with status `HELD`. No ledger entries exist yet, but the amount is
reserved and cannot be spent. Approving moves the money; rejecting sets `FAILED` and releases it.
Initial funds and reversals are not screened.

### Reversals

A reversal is a new transaction in the opposite direction with its own ledger entries. The original
entries are never edited; the original transaction is marked `REVERSED`. A transaction can be
reversed once (repeating the call returns the same reversal), a reversal cannot be reversed, and a
customer account must still hold the money.

### Reconciliation and tamper evidence

Each account's entries form a chain: every entry stores the previous entry's hash and its own
HMAC-SHA256. The report has `ok`, `balanced`, `totalDebits`, `totalCredits`, `entriesChecked`,
`problemCount` and the first 100 `problems`. It detects edited, deleted or inserted entries and
entries that disagree with their transaction.

It cannot detect the whole database being restored to an older state. It reads the full ledger in one
MongoDB transaction, so very large ledgers will need a background job.
Entries created before the hash chain existed are reported as problems.

### History and statement

History items include `direction` (`DEBIT` or `CREDIT`) relative to the account.
A statement returns `openingBalance`, `totalCredits`, `totalDebits`, `closingBalance` and
`entries` (`date`, `type`, `amount`, `balanceAfter`, `transactionId`, `counterparty`).
Months run midnight to midnight Indian Standard Time.

### Status codes

| Code | Meaning |
|---|---|
| 400 | invalid input |
| 401 | missing, invalid, expired or logged-out token |
| 403 | system user required |
| 404 | route or account not found (includes other users' accounts) |
| 409 | idempotency key reused, or the transaction is not in a state that allows the action |
| 422 | insufficient balance, inactive account, currency mismatch, or email already registered |
| 429 | rate limit exceeded |
| 500 | server error; retry a transfer with the **same** idempotency key |
