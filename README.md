# GigBid

A freelance marketplace with live bidding. Sellers (small businesses) post projects with a budget range
and a bid deadline. Freelancers place one bid per project and can lower or change it until the deadline.
When the deadline passes, the auction closes and the lowest bid wins. Ties go to whoever set that amount
first. Everyone on a project's page sees the lowest bid, the bid count and the winner update live.

The hard part is correctness under concurrency. A bid that arrives one millisecond after the deadline
must be rejected even when thousands arrive at once. A retried request must never create a second bid.
Exactly one winner must be chosen, by a fixed rule. All three are enforced inside MongoDB with single
atomic updates, not by checks in Node.

**Stack:** Node.js 20, TypeScript, Express 5, MongoDB 7 (Mongoose 8), Socket.IO 4, zod, JWT, React 19 +
TypeScript (Vite), Jest, Supertest, mongodb-memory-server, Docker Compose, GitHub Actions, k6.

Measured results (load, deadline race, winner correctness, idempotency, fan-out latency, indexes,
coverage) are in [RESULTS.md](RESULTS.md).

## Quick start

```bash
docker compose up --build
```

| URL | What |
|---|---|
| http://localhost:3001 | Web app: register as a seller or a freelancer |
| http://localhost:4000/api/docs | Swagger UI for the REST API |
| http://localhost:4000/api/health | Health check |
| `localhost:27018` | MongoDB 7 (database `gigbid`) |

To try a live auction, open the app in two browsers. Register a seller in one and post a project with a
deadline a few minutes away. Register a freelancer in the other and bid. Both pages update as bids
arrive, and the winner appears when the deadline passes.

Configuration (environment variables of the `api` service):

| Variable | Default | Meaning |
|---|---|---|
| `JWT_SECRET` | a dev-only value in compose | HMAC key for tokens, at least 32 characters |
| `JWT_TTL_SECONDS` | `28800` | Token lifetime |
| `BID_RATE_LIMIT_PER_MINUTE` | `30` | Bid requests per freelancer per minute |
| `CLOSER_INTERVAL_MS` | `1000` | How often the auction closer looks for due projects |
| `BCRYPT_ROUNDS` | `10` | Password hashing cost |

## Architecture

```mermaid
flowchart LR
    subgraph Browser
        UI[React + TypeScript SPA]
        SIO[socket.io-client]
    end
    subgraph web [web container: nginx]
        STATIC[static files]
        PROXY["/api and /socket.io proxy<br/>WebSocket upgrade"]
    end
    subgraph api [api container: Node 20]
        MW[Express middleware:<br/>JWT auth, zod validation,<br/>rate limit, error handler] --> R[Routes]
        R --> IDEM[IdempotencyService]
        IDEM --> BID[BidService:<br/>one atomic findOneAndUpdate]
        R --> PS[ProjectService]
        CLOSER[Auction closer<br/>polls every second] --> AS[AuctionService:<br/>atomic close + winner]
        BID --> EV[AuctionEvents]
        AS --> EV
        EV --> IO[Socket.IO server<br/>room per project]
    end
    DB[(MongoDB 7<br/>projects with embedded bids,<br/>users, idempotency keys)]

    UI --> STATIC
    UI --> PROXY --> MW
    SIO <--> PROXY <--> IO
    BID --> DB
    AS --> DB
    PS --> DB
    IDEM --> DB
```

**Why the bids live inside the project document.** MongoDB updates a single document atomically. With
the bids embedded, one conditional `findOneAndUpdate` can check every rule, append the bid and refresh
the lowest bid and the count, all in one atomic step:

- the project is OPEN;
- the database clock is before the deadline;
- the bidder is not the seller;
- the amount is within budget;
- the freelancer has no bid yet.

Closing works the same way: one update flips the status to CLOSED and picks the winner from the
embedded array. A project gets tens of bids, not millions, so the document stays small. The
[interview guide](INTERVIEW_GUIDE.md#2-how-the-deadline-race-is-prevented) explains what would break
with a separate `bids` collection and a read-then-write check.

## Project layout

```
api/
  src/
    app.ts, server.ts, main.ts     Express app; HTTP + Socket.IO + Mongo + closer wiring; entry point
    config.ts                      zod-validated environment
    models/                        Mongoose schemas and indexes (project with embedded bids, user, idempotency key)
    schemas.ts                     zod request schemas
    middleware/                    auth (JWT), validate, rate limit, error handler
    routes/                        auth, projects, bids
    services/                      bid (atomic place/update), auction (atomic close), project, idempotency,
                                   auth, bid-rules (why a bid was rejected), project-view (public summary)
    realtime/                      Socket.IO server with one room per project
    jobs/auction-closer.ts         interval job that closes due auctions
    openapi.ts                     OpenAPI 3.1 document served at /api/docs
  test/unit, test/integration      Jest; integration tests run on an in-memory MongoDB 7
  bench/index-benchmark.ts         explain("executionStats") before vs after indexes
web/                               React SPA, nginx config, Dockerfile
load/gigbid.js                     k6 load test
scripts/                           every measurement in RESULTS.md (see the table there)
```

## API

All responses are JSON. Errors always have the shape `{ "error": { "code", "message", "details"? } }`.

| Method | Path | Who | Notes |
|---|---|---|---|
| POST | `/api/auth/register` | anyone | `{ name, email, password, role: SELLER \| FREELANCER }` → `{ token, user }` |
| POST | `/api/auth/login` | anyone | → `{ token, user }` |
| GET | `/api/projects` | anyone | open projects; `minBudgetCents`, `maxBudgetCents`, `sort=deadline\|newest\|budget`, `page`, `limit` |
| POST | `/api/projects` | seller | `{ title, requirements, budgetMinCents, budgetMaxCents, deadline }`, deadline in ISO 8601 with offset |
| GET | `/api/projects/:id` | anyone | a signed-in freelancer also sees their own bid (`myBid`) |
| GET | `/api/projects/:id/bids` | owning seller | all bids, lowest first |
| POST | `/api/bids` | freelancer | `{ projectId, amountCents, message? }`; requires an `Idempotency-Key` header |
| PATCH | `/api/bids/:id` | bid owner | `{ amountCents, message? }`, only before the deadline |
| GET | `/api/bids/mine` | freelancer | my bids with each project's current state |

Socket.IO: the client emits `project:watch` with a project id and receives `project:update` (new or
changed bid) and `project:closed` (final status and winner). Both carry the public summary only:
status, deadline, bid count, lowest bid and winner. Other bidders' details are never broadcast.

Money is always integer cents. Times are stored and sent in UTC; the web app shows them in the
viewer's local time zone.

## Development

```bash
cd api && npm ci
npm test                 # 60 unit + integration tests (downloads a MongoDB 7 binary on first run)
npm run test:coverage
docker compose up -d mongo
MONGO_URL=mongodb://localhost:27018/gigbid JWT_SECRET=dev-secret-at-least-32-characters-long npm run dev
cd ../web && npm ci && npm run dev   # http://localhost:5174, proxies /api and /socket.io to :4000
```

## Reproducing the measurements

See [RESULTS.md](RESULTS.md). Each number there lists its exact command. In short:

```bash
docker compose down -v && BID_RATE_LIMIT_PER_MINUTE=1000000 docker compose up -d --build
scripts/load_test.sh                       # k6
scripts/measure.sh deadline-race           # also: winner-correctness, idempotency, fanout
(cd api && MONGO_URL=mongodb://localhost:27018/gigbid_bench npx tsx bench/index-benchmark.ts)
scripts/test_metrics.sh
scripts/ci_duration.sh
```
