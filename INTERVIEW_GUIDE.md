# GigBid interview guide

A study guide to explain every part of this codebase out loud. Read it with the code open. File paths
are relative to `api/src/` unless they start with `web/`, `scripts/` or `api/`.

## 1. Placing a bid, file by file

A freelancer types $420 on a project page and clicks **Place bid**.

**Browser**

1. `web/src/pages/ProjectPage.tsx` → `submit()` converts dollars to integer cents (`toCents` in
   `web/src/format.ts`). If the freelancer has no bid yet it sends `POST /api/bids` with
   `{ projectId, amountCents, message }`. It adds an `Idempotency-Key` header with a fresh
   `crypto.randomUUID()`; a retry of the same click would reuse it. If they already bid, it sends
   `PATCH /api/bids/:bidId` instead.
2. `web/src/api.ts` → `api()` adds `Authorization: Bearer <jwt>` from localStorage and turns an error
   response into an `ApiError` with the server's `code` and message.
3. In production, nginx in the `web` container (`web/nginx.conf`) proxies `/api/` to `api:4000`.

**Server: Express middleware chain**

4. `app.ts` → `createApp()` is the composition root: it builds every service and mounts the routers.
   `express.json({ limit: '100kb' })` has already parsed the body. Malformed JSON goes to the error
   handler as `400 MALFORMED_JSON`.
5. `routes/bid.routes.ts` → `router.post('/', freelancerOnly, limited, handler)`:
   - `middleware/auth.ts` → `requireAuth(auth, 'FREELANCER')` reads the bearer token and calls
     `services/auth.service.ts` → `verify()`, which accepts only HS256 and checks the signature and
     expiry. It sets `req.user = { id, role }`. A missing or invalid token gets `401 UNAUTHENTICATED`;
     a seller gets `403 FORBIDDEN`.
   - `middleware/rate-limit.ts` → `bidRateLimit()`: a fixed window of 30 bid requests per minute, keyed
     by **user id**, not IP. Over the limit gets `429 RATE_LIMITED`.
   - The handler checks the `Idempotency-Key` header (8–100 characters, else
     `400 IDEMPOTENCY_KEY_REQUIRED`). It then validates the body with `schemas.ts` → `placeBidSchema`
     through `middleware/validate.ts` → `parse()`, which throws `400 VALIDATION_FAILED` with a
     per-field list.

**Idempotency**

6. `services/idempotency.service.ts` → `execute(userId, key, hash, operation)`:
   - It inserts `{ userId, key, requestHash, state: IN_PROGRESS }` into `idempotencykeys`. The unique
     index on `(userId, key)` in `models/idempotency-key.model.ts` makes this insert the lock: of
     several concurrent copies, exactly one succeeds.
   - Duplicate key (`E11000`) → `replay()`. It returns the stored response with
     `Idempotent-Replayed: true`. If the original is still running it returns
     `409 REQUEST_IN_PROGRESS`; if the body differs, `422 IDEMPOTENCY_KEY_REUSED`.
   - Otherwise it runs the operation, `BidService.place()`, and stores the status and body as
     `COMPLETED`. A 4xx is stored too, so a retry gets the same answer. A 5xx deletes the key so the
     client can retry.

**The atomic bid**

7. `services/bid.service.ts` → `place()` issues one `findOneAndUpdate` on `projects`. The **filter**
   holds every rule:

   ```js
   { _id: projectId,
     status: 'OPEN', $expr: { $gt: ['$deadline', '$$NOW'] },   // open, by the DATABASE clock
     sellerId: { $ne: freelancer },                            // not your own project
     budgetMaxCents: { $gte: amountCents },                    // within budget
     'bids.freelancerId': { $ne: freelancer } }                // no bid from you yet
   ```

   The **update** is an aggregation pipeline:
   - Stage 1 appends the bid with `$concatArrays`. `placedAt`, `amountSetAt` and `updatedAt` are all
     `$$NOW`, and every user value is wrapped in `$literal`, so a message like `"$bids"` stays text and
     is never read as a field path.
   - Stage 2, `REFRESH_SUMMARY`, recomputes `bidCount` with `$size` and `lowestBidCents` with `$min`.

   The **projection** returns the summary fields plus only the new bid (`bids: { $elemMatch: { _id } }`),
   not the whole array.
8. If no document matched, MongoDB says only "nothing matched". `explain()` re-reads the project and
   asks `services/bid-rules.ts` → `rejectionReason()`, a pure function, for the precise error:
   `404`, `403 OWN_PROJECT`, `409 BIDDING_CLOSED`, `422 BID_ABOVE_BUDGET`, `409 BID_EXISTS`, or
   `409 BID_CONFLICT` if the state changed in between.
9. On success, `accepted()` builds the public summary (`services/project-view.ts` → `toSummary()`) and
   calls `this.events.bidAccepted({ ...summary, acceptedAt: Date.now() })`.

**Socket broadcast**

10. `realtime/socket-server.ts` → `bidAccepted` emits `project:update` to the room `project:<id>` with an
    `emittedAt` timestamp. Only sockets that sent `project:watch` for that project are in the room.
    Rooms are an in-memory map in this process, so the emit is a loop over that room's sockets, not a
    broadcast to everyone.
11. The response goes back through the route: `201 { bid, project }`. The idempotency service stored
    this exact body, so a retry gets the same bytes.

**Back in the browser**

12. `web/src/components/useProjectUpdates.ts` opened a Socket.IO connection when the page mounted and
    sent `project:watch`. On `project:update`, `ProjectPage.applySummary()` merges the new lowest bid
    and count into state and flashes the live panel. Every other viewer of the page gets the same event.
    The seller's page also reloads the full bid list.

**Closing the auction** happens separately:

- `jobs/auction-closer.ts` runs every `CLOSER_INTERVAL_MS` (1 s by default) and calls
  `services/auction.service.ts` → `closeDueProjects()`.
- That finds OPEN projects past their deadline and closes each with one atomic update. The filter
  re-checks `status: 'OPEN'` and `deadline <= $$NOW`. The pipeline sets `CLOSED` and picks the winner
  with `$sortArray` by `{ amountCents: 1, amountSetAt: 1, _id: 1 }`.
- It then emits `project:closed`. The page shows the winner banner; the "My bids" page shows Won/Lost.

## 2. How the deadline race is prevented

**In one sentence:** the "is bidding still open?" check and the "save the bid" write are the same single
database operation, and that operation reads the database's own clock.

**What would break without it.** The obvious code reads, checks, then writes:

```js
const project = await Project.findById(id);              // 1. read
if (project.deadline <= new Date()) throw closed();      // 2. check, with the Node server's clock
project.bids.push(bid); await project.save();            // 3. write
```

Picture the deadline at 12:00:00.000:

| Time | Request A (a bid) | Auction closer |
|---|---|---|
| 11:59:59.998 | reads the project: OPEN, deadline in the future ✔ | |
| 12:00:00.000 | *(waiting: event loop busy, GC pause, slow network to MongoDB)* | reads the project, picks the winner from the current bids, saves CLOSED |
| 12:00:00.050 | pushes its bid and saves | |

Request A's bid was written **after** the deadline and **after** the winner was chosen. Depending on how
`save()` writes, it either lands in a closed auction, possibly lower than the announced winner, or
overwrites the closer's changes: a lost update.

Under load these gaps between the read and the write are routine, not rare. In the deadline-race
measurement, 4,903 of 7,394 requests sent before the deadline reached MongoDB after it. A read-then-write
version would have accepted many of them.

**Three things make GigBid correct:**

1. **Check and write are atomic.** `findOneAndUpdate(filter, update)` runs on one document under that
   document's lock inside MongoDB. If the filter matches, the update happens; nothing can happen in
   between. No match means no write: the bid is rejected.
2. **One clock, the database's.** `$expr: { $gt: ['$deadline', '$$NOW'] }`: `$$NOW` is MongoDB's time for
   that operation. Several Node servers with slightly different clocks cannot disagree, and the stored
   `placedAt`, also `$$NOW`, proves when the write happened.
3. **Closing uses the same kind of guard.** The closer's update requires `status: 'OPEN'`, and bid
   writes require `status: 'OPEN'` too. Once a project is CLOSED, no bid can match, and the winner is
   computed in the same write that closes it. So the winner always comes from the final bid list.

**Why the closer's timing does not matter for correctness.** Bids are rejected at the exact deadline by
the filter, whether or not the closer has run. If the closer is 900 ms late, the winner is announced
900 ms late, but no late bid gets in. That is why a simple `setInterval` is enough. It is also safe on
many servers: two closers racing for the same project both run the conditional update, and only one
matches `status: 'OPEN'`.

**How it was measured** (`scripts/deadline-race.mjs`):

- 15,000 requests over 5 runs, spread over ±400 ms around the deadline.
- An accepted bid is counted as late if either the database wrote it at or after the deadline, or the
  client sent it at or after the deadline. The send-time check does not depend on the server's
  timestamps at all.
- Result: 0 by both checks, and 0 stored bids written late.

**Why embedding the bids matters here.** With a separate `bids` collection, a new bid and the project's
status would be two documents. The insert can't be made conditional on another document's state without
a multi-document transaction. Closing would need one too, to read all bids and flip the status
atomically. Embedding puts everything a bid decision depends on in one document, where MongoDB's
single-document atomicity is enough.

## 3. Design decisions and trade-offs

### MongoDB instead of SQL here

**For this app:**

- A project and its bids are always read and written together.
- The core rules all fit in one atomic document update.
- The aggregation-pipeline update (`$concatArrays`, `$min`, `$sortArray`) keeps the summary fields
  consistent in the same write.

**What PostgreSQL would look like:** a `bids` table, with `SELECT … FOR UPDATE` on the project row, or a
conditional `INSERT … SELECT … WHERE now() < deadline`, inside a transaction. The constraint
`UNIQUE (project_id, freelancer_id)` would replace the `$ne` filter. It would work just as well; SQL wins
for ad-hoc reporting across bids, such as "all bids by this freelancer this year, with joins".

**Costs of embedding:**

- A document is capped at 16 MB. A bid is about 150 bytes, so that is roughly 100k bids, and a gig gets
  tens. A huge auction would need bucketing or a separate collection plus transactions.
- Every bid rewrites the document, and `$min` / `$size` are O(bids) per write.
- "My bids" needs a multikey index on `bids.freelancerId`.

### Atomic conditional updates instead of transactions or locks

A single-document `findOneAndUpdate` is the cheapest correct option: no transaction, no lock held across
round trips, no retry loop. The trade-off is that the update says only "matched or not". That is why
`bid-rules.ts` re-reads to explain the rejection. The re-read is only for the error message; the decision
was already made atomically. If every rule passes on re-read, the state changed in between, and the client
gets `409 BID_CONFLICT`.

### Idempotency keys

A client that times out does not know whether its bid was saved. Without a key, a retry either fails
with `BID_EXISTS`, confusing the user, or, on an endpoint without that rule, creates a duplicate. With a
key, the retry returns the original `201` response.

How it works:

- **The lock:** the unique index on `(userId, key)`, so concurrent copies cannot both run.
- **The fingerprint:** a request hash, so reusing a key for a different request is caught (`422`).
- **Storing 4xx:** a retry sees the same answer.
- **Releasing on 5xx:** the client can retry.
- **Expiry:** keys expire after 24 h through a TTL index.

Honest limitations:

- If the process crashes after reserving the key but before storing the response, the key stays
  `IN_PROGRESS` until the TTL. The fix is a lease: store `lockedUntil` and let a retry take over after it.
- The bid write and the key update are two writes, not one transaction. A crash between them leaves the
  bid saved and the key stuck in progress. A transaction, or storing the key inside the project
  document, would close that gap.

### Rate limiting

There is a fixed window of 30 bid writes per minute per **user**. It runs after authentication, so the
key is the JWT's user id; IP limits punish everyone behind one office NAT. It protects the hot document
and the event loop from a script hammering one auction.

The store is in memory, per process: with N servers each user effectively gets N × 30. The production fix
is a shared Redis store. For the load tests the limit was raised through an environment variable, and
RESULTS.md says so.

### JWT (stateless) authentication

Any API instance can verify a token with the shared secret, with no session store. Three settings matter:

- `verify()` accepts only HS256. A token claiming `alg: none`, or an asymmetric algorithm, is rejected;
  a unit test covers the `none` case.
- Tokens carry only the user id (`sub`) and role.
- Lifetime is 8 h.

The trade-off: you cannot revoke a single token before it expires without adding a denylist or short
tokens plus refresh tokens.

### Socket.IO rooms

Each project page joins `project:<id>`, so an update goes only to that project's viewers, not to every
connected socket. Watching is public, like the page. Events carry only the public summary (lowest bid,
count, winner), never other bidders' amounts or ids beyond the winner.

Scaling to many servers:

- Each Node process knows only its own sockets, so you add `@socket.io/redis-adapter` to relay emits
  between processes.
- Load balancers need sticky sessions for the long-polling fallback, or clients must use
  WebSocket-only.

Socket.IO adds reconnection, the polling fallback and rooms on top of raw WebSockets. The UI also never
trusts the socket alone: it loads the full state over REST, and sockets only push changes.

### The auction closer: polling instead of one timer per auction

A `setTimeout` per project is lost on restart and duplicated across servers. A poll every second is
restart-safe (state lives in MongoDB) and multi-server-safe (the conditional close). It uses the
`browse_by_deadline` index (`status`, `deadline`). The cost is up to one interval of delay before the
winner is announced. Correctness does not depend on it, as section 2 explains.

### Money and time

- **Money:** integer cents everywhere, because floating point cannot represent $0.10 exactly. The UI
  converts at the edges.
- **Time:** stored and compared in UTC; MongoDB dates are UTC milliseconds. The deadline is accepted
  only as ISO 8601 with an offset, so "5 pm" is never ambiguous. The UI shows times in the viewer's local
  zone. The countdown is display-only; the server decides.

### Validation and errors

- **zod** schemas validate every body, query and path parameter at the edge. For example
  `budgetMin ≤ budgetMax`, positive integer cents, and `limit ≤ 100`.
- **One error shape:** `{ error: { code, message, details } }` for everything, including 404 routes,
  malformed JSON and unexpected 500s. Unexpected errors are logged and never leak stack traces.
- **Codes** are stable strings (`BIDDING_CLOSED`, `BID_EXISTS`) that the client can switch on.

### Indexes (and the mistake I measured and fixed)

The browse indexes follow ESR: **E**quality (`status`), then **S**ort (`deadline, _id`), then **R**ange
(budget fields).

My first version put the budget fields right after `deadline` and left out `_id`. Every browse sort ends
with `_id` as a tie-breaker, for stable pagination. So MongoDB found the open projects through the index
but still had to fetch and sort all 51k of them in memory for each page. `explain` showed a `SORT` stage
and 51,211 documents examined.

Adding `_id` right after the sort field let MongoDB walk the index in order and stop at 20. Results:

- documents examined 51,211 → 20;
- page query 109 ms → 1.66 ms on 500k projects;
- under k6, browse throughput +91% and MongoDB CPU down from about 820% to 345%.

The other indexes:

- `freelancer_bids` (multikey on `bids.freelancerId`) for "My bids";
- `bid_lookup` (on `bids._id`) for PATCH;
- `seller_projects`.

### Testing strategy

- **Unit tests** cover pure logic: `bid-rules`, the zod schemas, JWT edge cases.
- **Integration tests** cover everything that touches MongoDB, through the real Express app (Supertest)
  on an **in-memory MongoDB 7** (mongodb-memory-server). It is a real `mongod`, so `$$NOW`,
  `$sortArray` and the unique indexes behave exactly as in production.
- **Concurrency tests** fire real parallel requests: bursts straddling a deadline, concurrent copies of
  one idempotency key, tie-breaking.
- **End-to-end tests:** `server.int.test.ts` starts the real server on a random port, with the background
  closer, and receives the winner over a WebSocket. It also holds the regression test for the Socket.IO
  bug below.

**A bug the tests had missed.** In Docker, a Socket.IO long-polling request crashed the API with
`ERR_HTTP_HEADERS_SENT`. Express was added as a request listener *after* Socket.IO attached, so both
answered the same request: Express with a 404, engine.io with the handshake. The tests only used the
WebSocket transport.

Fix: create the HTTP server around the Express app, then call `io.attach()`, which lets engine.io
intercept `/socket.io` first. I added a test that does a polling handshake and confirmed it fails on the
old code (commit `4333b97`).

## 4. Likely interview questions (with short answers)

**Node.js and Express**

1. **How does Node handle 1,500 requests a second on one thread?** The event loop. Request handling is
   mostly waiting on I/O (MongoDB, sockets). While one request waits, the loop runs others; libuv and the
   driver's connection pool do the I/O. CPU work blocks everyone, so it must stay small: JSON, bcrypt.
   In the k6 test the API process was at 100% of one core, so CPU per request is the limit.
2. **Then why bcrypt?** bcrypt is CPU-heavy by design, which blocks the event loop for every login. The
   `bcryptjs` cost is configurable (`BCRYPT_ROUNDS`); with more traffic you'd use the native `bcrypt`
   package (runs on the libuv thread pool) or argon2. Login is rare compared with bids.
3. **How does Express middleware work?** An ordered list of `(req, res, next)` functions. Each one either
   ends the response or calls `next()`. Errors skip to the 4-argument error handler. Order matters:
   `requireAuth` runs before `bidRateLimit` so the limit can key on `req.user.id`. Express 5 also forwards
   errors thrown or rejected in async handlers to the error handler, so there is no try/catch boilerplate.
4. **What is the composition root in `app.ts` for?** Dependencies are built in one place and passed in.
   Tests call `createApp(testConfig(), new RecordingEvents())` with a fake event sink and a test database;
   production passes Socket.IO.
5. **How would you scale to several API servers?** Run N processes or containers behind a load balancer.
   You then need:
   - the Socket.IO Redis adapter, so emits reach clients on other servers;
   - sticky sessions, or WebSocket-only transport;
   - a shared rate-limit store.

   JWT already works anywhere. The closer can run everywhere because closes are conditional.

**MongoDB and concurrency**

6. **Why are the bids embedded?** Single-document atomicity: every rule and the write are one operation.
   Section 2 covers it; the trade-off is the 16 MB limit.
7. **What does `$$NOW` give you?** One clock, MongoDB's, constant within an operation. App servers'
   clocks can drift; the database is the single judge.
8. **Why the aggregation-pipeline form of update?** So the update can compute from the document itself:
   append to the array, then set `lowestBidCents` to the `$min` of the new array. Classic operators
   (`$push`, `$min`) can't compute the new minimum after an update that *raises* a bid.
9. **Why `$literal` around user values?** In a pipeline, a string starting with `$` is a field path. A
   message of `"$requirements"` would copy the requirements field. `$literal` makes it data.
10. **How is the winner chosen, and is it deterministic?** `$sortArray` by
    `(amountCents, amountSetAt, _id)`: lowest amount, then whoever set that amount first, then bid id as
    the final tie-breaker. Changing only the message keeps `amountSetAt`, so you don't lose your place.
    Measured on 300 auctions, 206 with ties: 300/300 correct.
11. **What happens if two closers run at once?** Both send the conditional update. MongoDB applies the
    first; the second's filter (`status: 'OPEN'`) no longer matches, so it returns null and emits nothing.
12. **When would you need a multi-document transaction?** When a rule spans documents. For example,
    escrow that debits a wallet when a winner is chosen (see craft demo C), or bids in their own
    collection.
13. **How do the indexes work, and how did you verify them?** ESR order (section 3). Verified with
    `explain("executionStats")`: `totalDocsExamined` went from 500,000 to 20, and the plan from
    `COLLSCAN → SORT` to `IXSCAN → LIMIT`. Fixing my first version took browse throughput from 908 to
    1,731 req/s.
14. **What does a multikey index on `bids.freelancerId` cost?** One index entry per bid, not per project,
    so it grows with bids, and every bid write updates it. It's what makes "My bids" fast.
15. **Why `skip/limit` pagination, and what's wrong with it?** It is simple and supports jumping to a
    page, but `skip(n)` still walks n index entries, so deep pages get slower. A cursor (`deadline, _id`
    after the last row) is O(page). The `_id` tie-breaker already makes order stable, so switching is easy.

**API design and reliability**

16. **Why POST to create and PATCH to update a bid?** A POST creates a new resource
    (`201` + the resource). A PATCH changes part of an existing one by id. POST isn't idempotent, hence
    the idempotency key. PATCH sets an absolute amount, so it is naturally idempotent.
17. **Why 409 for a closed auction and 422 for over-budget?** 409 means the request conflicts with the
    resource's current state; it might have worked earlier. 422 means the request is well-formed but
    breaks a business rule about its content. 400 is for malformed input.
18. **What happens to concurrent copies of one idempotency key?** Exactly one insert wins the unique
    index. The others get the stored response if it's finished (with `Idempotent-Replayed: true`) or
    `409 REQUEST_IN_PROGRESS`. Measured: 0 duplicates in 2,000 requests.
19. **Why rate limit by user and not by IP?** Offices and mobile carriers share IPs. The limit protects
    against one account hammering; IP limits belong at the edge (nginx, CDN) for anonymous traffic.
20. **How do you keep other bidders' amounts private?** The public view and the socket summary contain
    only the lowest amount, the count and the winner. A freelancer's GET returns only their own bid
    (`$elemMatch` on their id). The full list is owner-only (`GET /projects/:id/bids`, checked against
    `sellerId`).

**Real-time**

21. **What happens if a socket disconnects and misses an update?** socket.io-client reconnects
    automatically, and the hook re-sends `project:watch` on every `connect`. Events missed while
    disconnected are not replayed; the page state is only as fresh as the last event. A production
    version would re-fetch the project over REST on reconnect, or include a version number in each event
    so the client can detect gaps.
22. **What did fan-out latency measure, and what limits it?** From the moment the API's write returned
    to receipt by each of M clients: p95 9 ms for 100 clients, 25 ms for 1,000. The cost is one
    serialization plus M socket writes on the event loop. Beyond one server it's the Redis adapter hop.

**Testing**

23. **Why mongodb-memory-server instead of mocking Mongoose?** The logic lives in MongoDB operators
    (`$$NOW`, `$sortArray`, unique indexes). A mock would test my assumptions about MongoDB, not MongoDB.
    Each test file gets its own database, and indexes are synced so uniqueness is enforced.
24. **How do you test a deadline without sleeping for minutes?** Deadlines a few hundred milliseconds in
    the future. A burst test schedules requests on both sides of the deadline and asserts that no
    accepted bid's database timestamp is at or after it. The background closer is tested end to end with
    a 100 ms interval.
25. **How do you know the race test would catch a broken implementation?** It checks independently of
    the server's code: an accepted request that the *client* sent after the deadline is a failure
    whatever the server recorded. Replace the atomic filter with read-check-write and requests that were
    in flight at the deadline would be accepted late. Under the measured load, 4,903 requests were in
    flight.

## 5. Craft-demo features you could be asked to add live

### A. Reverse auction with a minimum decrement

*Rule:* a new or updated bid must be at least $X (for example 2%) below the current lowest bid.

1. `models/project.model.ts`: add `minDecrementCents: Number` (default 0). In `schemas.ts`, add it to
   `createProjectSchema` as optional non-negative cents.
2. `services/bid.service.ts`: add the rule to **the filter**, so it stays atomic:

   ```js
   $or: [{ lowestBidCents: null },
         { $expr: { $lte: [amount, { $subtract: ['$lowestBidCents', '$minDecrementCents'] }] } }]
   ```

   A check in Node would race with another bid lowering the minimum.
3. `services/bid-rules.ts`: add `BID_NOT_LOW_ENOUGH` (409, with the required maximum in the message) and
   pass `lowestBidCents` and `minDecrementCents` into the context. Unit test it.
4. On update: the freelancer who currently holds the lowest bid is compared with their own bid. Decide
   whether they must beat it or may raise; a simple choice is that updates must also respect the rule.
5. UI: show "Your bid must be ≤ $Y" from the live summary; add `minDecrementCents` to `ProjectSummary`.
6. Tests: two concurrent bids that both satisfy the rule against the *old* minimum. Only the first
   should pass.

### B. The seller picks the winner manually

*Rule:* at the deadline the project goes to `AWARDING`, not `CLOSED`. The seller then has N days to
choose any bid, not necessarily the lowest.

1. Statuses become `OPEN → AWARDING → CLOSED`. The closer sets `AWARDING` (same conditional update,
   minus the winner selection) and emits `project:awarding`.
2. Add `POST /api/projects/:id/award { bidId }` (seller only). It is one atomic update:
   filter `{ _id, sellerId: me, status: 'AWARDING', 'bids._id': bidId }`. The update sets the winner from
   that bid (with `$filter` over `bids`), `status: 'CLOSED'` and `closedAt: $$NOW`. A double click or two
   tabs → only the first matches. Add an idempotency key for retries.
3. Fallback: the closer's query also picks up `AWARDING` projects past `awardDeadline` and applies the
   lowest-bid rule, so a project is never stuck.
4. Bid writes already require `OPEN`, so nothing changes there.
5. UI: on the seller's bid table, an "Award" button per bid while `AWARDING`.

### C. Escrow / payment status

*Rule:* after a winner is chosen, the seller funds escrow, the freelancer delivers, and the seller
releases payment. The flow is
`AWAITING_FUNDING → FUNDED → DELIVERED → RELEASED`, with `REFUNDED` on cancel.

1. A new `contracts` collection, one per closed project:
   `{ projectId (unique), sellerId, freelancerId, amountCents, status, history: [{ status, at, by }] }`.
   The auction close creates it. Make that idempotent with the unique `projectId`: insert after close,
   and ignore a duplicate key.
2. A state machine in one place: `ALLOWED = { AWAITING_FUNDING: ['FUNDED', 'REFUNDED'], … }`, plus who
   may make each transition. Every transition is a conditional update,
   `{ _id, status: <expected from-state> }` → `$set status` + `$push history`. Two concurrent "release"
   clicks → one succeeds, the other gets `409`.
3. A payment provider call such as "fund": create the provider payment with **our** idempotency key
   (the contract id plus the transition). Move to `FUNDED` only from the provider's webhook, verifying
   its signature and treating it idempotently by event id. Never trust the browser's "payment succeeded".
4. If money moves between internal balances, that is the case for a multi-document transaction: debit
   the seller's wallet, credit escrow and update the contract atomically.
5. Endpoints: `POST /api/contracts/:id/fund | deliver | release | refund`. Push contract status over the
   existing Socket.IO room.
