# Results

Every number below was produced by a script in this repository. Nothing is estimated. Measured on
2026-12-20 (UTC) at commit `f7e6e8e` or later; no application code changed after that commit.

**Machine:** Apple M4 laptop (10 cores, 16 GB RAM) running Docker Desktop 29.7, with a VM of 10 CPUs and
7.7 GiB. The API runs as **one Node 20 process** (one CPU core), next to MongoDB 7.0 in its own container.
k6 and the measurement scripts run in containers on the same compose network. They call the API directly
on `api:4000`, without the nginx hop, and share the Docker VM's clock with the API and MongoDB.

**Setup for the load and concurrency measurements:** a fresh stack with the bid rate limit raised from 30
to 1,000,000 a minute. The scripts send hundreds of bids per freelancer per minute, which the production
limit would rightly reject.

```bash
docker compose down -v && BID_RATE_LIMIT_PER_MINUTE=1000000 docker compose up -d --build
```

## Summary

| # | Metric | Result | Command |
|---|---|---|---|
| 1 | `POST /api/bids` under load, 50 VUs | **1,478.6 req/s**, p50 32.9 ms, p95 41.2 ms, p99 47.1 ms, 0 errors | `scripts/load_test.sh` |
| 1 | `GET /api/projects` under load, 50 VUs | **1,731.3 req/s**, p50 28.0 ms, p95 40.2 ms, p99 46.7 ms, 0 errors | `scripts/load_test.sh` |
| 2 | Late bids wrongly accepted, 15,000 bids straddling the deadline in 5 runs | **0** (2,491 accepted in time, 12,509 rejected) | `scripts/measure.sh deadline-race` |
| 3 | Winner correctness, 300 auctions (206 with ties for the lowest bid) | **300 / 300 = 100%** | `scripts/measure.sh winner-correctness` |
| 4 | Duplicate bids created, 2,000 requests (400 bids × 5 copies, same key) | **0**; all 856 replays byte-identical to the original | `scripts/measure.sh idempotency` |
| 5 | Bid accepted → update received, 1,000 socket clients | **p50 14 ms, p95 25 ms**; 30,000 / 30,000 delivered | `scripts/measure.sh fanout` |
| 6 | Browse query time, 500k projects, before → after indexes | **109.0 → 1.66 ms (−98.5%)**, documents examined 500,000 → 20 | `api/bench/index-benchmark.ts` |
| 7 | Tests and coverage | **60 tests** (18 unit, 42 integration), **96.95% lines** | `scripts/test_metrics.sh` |
| 8 | CI pipeline duration (GitHub Actions) | **46 s** with warm caches (53 s cold) | `scripts/ci_duration.sh` |

Script outputs are written to `scripts/out/*.json`, which git ignores.

## 1. Load test (k6)

`load/gigbid.js` runs each scenario alone for 30 s with 50 constant virtual users and no think time.

- **Setup:** creates 1 seller, 60 freelancers and 4,000 open projects through the API.
- **POST /api/bids:** iteration *i* bids on project *i mod 4000* as freelancer *⌊i / 4000⌋*, with a unique
  `Idempotency-Key`. Every request is therefore a new, valid bid, and the writes spread across projects
  instead of hitting one document.
- **GET /api/projects:** picks a random sort (deadline, newest or budget) and a page from 1 to 5. Half
  the requests add a minimum-budget filter. Each response includes a total count, so every request runs a
  `find` and a `countDocuments`.

```bash
scripts/load_test.sh     # VUS, DURATION and PROJECTS can be overridden
```

| Endpoint | Requests | Req/s | p50 | p95 | p99 | Max | Errors |
|---|---|---|---|---|---|---|---|
| `POST /api/bids` | 44,357 | 1,478.6 | 32.88 ms | 41.21 ms | 47.05 ms | 275.7 ms | 0% |
| `GET /api/projects` | 51,940 | 1,731.3 | 28.02 ms | 40.19 ms | 46.73 ms | 412.2 ms | 0% |

**Where the limit is.** I sampled `docker stats` every 3 s during the run. In both scenarios the API
container sat at 100–114% CPU, meaning the single Node process had its one core fully busy, while
MongoDB used 35–60% (bids) and about 345% (browse). Throughput here is bounded by one Node process, not by
the database. Running several API processes behind a load balancer would scale it. Socket.IO would then
need the Redis adapter so events reach clients connected to other processes; this is not built.

**The same test before the index fix.** The first k6 run used an image built before the index change
in section 6. The browse indexes then did not include the sort's `_id` tie-breaker, so every browse
request sorted all 4,000 open projects in memory. `POST /api/bids` was unaffected.

| `GET /api/projects` | Req/s | p50 | p95 | p99 | MongoDB CPU |
|---|---|---|---|---|---|
| Indexes without the sort key | 907.9 | 53.14 ms | 87.12 ms | 106.06 ms | ~820% |
| Final indexes | 1,731.3 | 28.02 ms | 40.19 ms | 46.73 ms | ~345% |
| Change | **+90.7%** | −47.3% | **−53.9%** | −55.9% | |

## 2. Deadline correctness under concurrency

`scripts/deadline-race.mjs` makes 20 projects per run, all with the same deadline 10 s away. Before the
burst, 75 freelancers place a bid on every project.

The burst then fires 3,000 requests evenly across an 800 ms window centred on the deadline, so 400 ms
before it to 400 ms after:

- 1,500 new bids (`POST`) from 75 other freelancers;
- 1,500 changes (`PATCH`) to the early bids.

A late bid counts as wrongly accepted if it was accepted although:

- **by write time:** the database wrote it at or after the deadline, judged by the `placedAt` or
  `updatedAt` value MongoDB set with `$$NOW`; or
- **by send time:** the client sent it at or after the deadline. This is independent of the server's own
  bookkeeping, since a request cannot be written before it is sent.

Afterwards the script also scans every stored bid in MongoDB for one written at or after its project's
deadline, and checks that every project closed. The client, the API and MongoDB share one clock.

```bash
scripts/measure.sh deadline-race     # RUNS=5, PROJECTS=20, WINDOW_MS=800 by default
```

| Run | Attempted | Sent before deadline | Sent at/after | Accepted (written before deadline) | Rejected `BIDDING_CLOSED` | …of which sent before deadline (in flight) | Late wrongly accepted (write time) | Late wrongly accepted (send time) | Stored bids written late | Projects closed |
|---|---|---|---|---|---|---|---|---|---|---|
| 1 | 3,000 | 1,400 | 1,600 | 398 | 2,602 | 1,002 | 0 | 0 | 0 | 20/20 |
| 2 | 3,000 | 1,497 | 1,503 | 521 | 2,479 | 976 | 0 | 0 | 0 | 20/20 |
| 3 | 3,000 | 1,497 | 1,503 | 523 | 2,477 | 974 | 0 | 0 | 0 | 20/20 |
| 4 | 3,000 | 1,500 | 1,500 | 547 | 2,453 | 953 | 0 | 0 | 0 | 20/20 |
| 5 | 3,000 | 1,500 | 1,500 | 502 | 2,498 | 998 | 0 | 0 | 0 | 20/20 |
| **Total** | **15,000** | 7,394 | 7,606 | **2,491** | **12,509** | 4,903 | **0** | **0** | **0** | 100/100 |

There were no other responses: no 5xx and no unexpected error codes.

**Reading the "in flight" column.** 4,903 requests were sent before the deadline but reached MongoDB
after it, and were rejected. That is the intended rule: the deadline is judged by the database clock at
the moment of the write, the only point where "before" and "after" can be decided atomically. These
requests were queued because 3,000 requests in 800 ms, each project receiving 150 writes, saturate the
single Node process. Every request sent before the deadline was either accepted or rejected in flight:
2,491 + 4,903 = 7,394.

## 3. Winner correctness

`scripts/winner-correctness.mjs` runs 300 auctions at the same time:

- 10 auctions get no bids.
- 290 auctions get 3–8 bidders from a pool of 8, each bidding one of only three amounts, so most auctions
  contain ties. About 40% of bidders then update their bid. About 30% of those updates keep the same
  amount, which must not move the bid's place in the tie order.

Within an auction the requests are sent one after another, so the script knows the true order. Its
expected winner is the lowest amount, with ties going to whoever set that amount first. It computes this
itself, without the server's timestamps, and compares it with the winner the server announced after the
background closer ran.

```bash
scripts/measure.sh winner-correctness     # AUCTIONS=300 by default
```

| Auctions | With a tie for the lowest amount | Without bids | Bid requests | Closed | Correct winner |
|---|---|---|---|---|---|
| 300 | 206 | 10 | 2,181 | 300 | **300 (100%)** |

## 4. Idempotency

`scripts/idempotency.mjs` sends 400 distinct bid requests, five copies each, all with the same
`Idempotency-Key` per request:

- 200 requests send their copies **one after another** (client retries);
- 200 requests send their copies **all at once** (a double click, or a retry racing the original).

The script then counts the bids actually stored in MongoDB.

```bash
scripts/measure.sh idempotency     # COPIES=5 by default
```

| Mode | HTTP requests | Responses | Replays identical to the original |
|---|---|---|---|
| Sequential | 1,000 | 200 × `201` (original), 800 × `201` replay (`Idempotent-Replayed: true`) | 800 / 800 |
| Concurrent | 1,000 | 200 × `201` (original), 56 × `201` replay, 744 × `409 REQUEST_IN_PROGRESS` | 56 / 56 |

| Check | Result |
|---|---|
| Bids stored for the 400 requests | 400 (one per request) |
| **Duplicates created** | **0** |
| Missing bids | 0 |
| Same key, different body | `422 IDEMPOTENCY_KEY_REUSED` |
| Different key after the bid succeeded | `409 BID_EXISTS` (the one-bid-per-freelancer rule in the update filter) |

When a copy arrives while the original is still running, it gets `409 REQUEST_IN_PROGRESS` and can retry.
Replaying a response that does not exist yet is impossible, and running the bid twice is wrong. The
concurrent copies arrive within a millisecond or two of each other, so most of them see the original in
progress.

## 5. Real-time fan-out latency

`scripts/fanout.mjs` connects M Socket.IO clients over WebSocket. Each joins one project's room, then 30
bids are placed one at a time, 200 ms apart. Each client records the time it received `project:update`
minus `acceptedAt`, the moment the API's database write returned, just before the emit.

```bash
scripts/measure.sh fanout     # CLIENTS=100,500,1000 and BIDS=30 by default
```

| Clients | Deliveries expected | Delivered | p50 | p95 | p99 | Max |
|---|---|---|---|---|---|---|
| 100 | 3,000 | 3,000 | 4 ms | 9 ms | 11 ms | 14 ms |
| 500 | 15,000 | 15,000 | 9 ms | 18 ms | 22 ms | 24 ms |
| 1,000 | 30,000 | 30,000 | 14 ms | 25 ms | 27 ms | 31 ms |

Caveats:

- **Resolution:** timestamps are `Date.now()`, so 1 ms.
- **Client load:** all M clients run in one Node process, so the numbers include that process
  deserializing M messages per bid. The latency one real viewer sees is lower; these are an upper bound.
- **Not measured:** fan-out across several API servers, which would need the Redis adapter and is not
  built.

## 6. Browse query time before vs after indexes

`api/bench/index-benchmark.ts` seeds a throwaway database with 500,000 projects: a fixed random seed,
10% open with deadlines over the next 60 days, the rest closed. That leaves 51,211 open and biddable.

The benchmark measures each browse query the API runs with only the `_id` index, then runs
`Project.syncIndexes()` to create the indexes the model declares, and measures again. The filter, sort and
projection are imported from `ProjectService`, so they match the real API code.

- **Plans and documents examined** come from `explain("executionStats")`.
- **Times** are the median of 15 timed runs of the page query (`limit 20`) and of its `countDocuments`.

```bash
docker compose up -d mongo
cd api && MONGO_URL=mongodb://localhost:27018/gigbid_bench npx tsx bench/index-benchmark.ts
```

**Final indexes**, for example `{ status: 1, deadline: 1, _id: 1, budgetMaxCents: 1, budgetMinCents: 1 }`:

| Query | Page query before | after | Change | Count before | after | Change | Docs examined before → after | Plan after |
|---|---|---|---|---|---|---|---|---|
| Browse by deadline | 109.02 ms | 1.66 ms | **−98.5%** | 100.92 ms | 9.36 ms | −90.7% | 500,000 → 20 | `IXSCAN → FETCH → LIMIT` |
| Budget filter + deadline | 111.89 ms | 2.01 ms | **−98.2%** | 106.66 ms | 25.01 ms | −76.6% | 500,000 → 20 | `IXSCAN → FETCH → LIMIT` |
| Newest first | 110.67 ms | 1.46 ms | **−98.7%** | 100.39 ms | 9.20 ms | −90.8% | 500,000 → 20 | `IXSCAN → FETCH → LIMIT` |
| Highest budget | 108.78 ms | 1.42 ms | **−98.7%** | 100.20 ms | 9.17 ms | −90.8% | 500,000 → 20 | `IXSCAN → FETCH → LIMIT` |

Before the indexes, every query was `COLLSCAN → SORT`.

**My first index design** (commit `4c747ef`), for example `{ status: 1, deadline: 1, budgetMaxCents: 1,
budgetMinCents: 1 }`, did not include the `_id` tie-breaker that every browse sort ends with. MongoDB
used the index to find the 51,211 open projects but still had to fetch and sort all of them in memory to
return one page:

| Query | Page query before → after | Change | Docs examined after | Plan after |
|---|---|---|---|---|
| Browse by deadline | 115.08 → 54.69 ms | −52.5% | 51,211 | `IXSCAN → FETCH → SORT` |
| Budget filter + deadline | 114.72 → 30.27 ms | −73.6% | 26,369 | `IXSCAN → FETCH → SORT` |
| Newest first | 115.23 → 57.79 ms | −49.9% | 51,211 | `IXSCAN → FETCH → SORT` |
| Highest budget | 113.69 → 55.69 ms | −51.0% | 51,211 | `IXSCAN → FETCH → SORT` |

Putting the full sort key right after `status` (the ESR rule: Equality, Sort, Range) lets MongoDB walk the
index in order and stop after 20 documents. That fix is commit `f7e6e8e`. The budget filter fields placed
after the sort key are checked inside the index, so projects outside the budget are skipped without being
fetched. The `countDocuments` for the budget filter improved less (−76.6%), because counting still has to
visit every matching index key.

## 7. Tests and coverage

```bash
scripts/test_metrics.sh
```

| Unit tests | Integration tests | Total | Failed | Lines | Statements | Branches | Functions |
|---|---|---|---|---|---|---|---|
| 18 | 42 | **60** | 0 | **96.95%** (382 / 394) | 97.08% | 89.76% | 97.67% |

The integration tests run the real Express app, through Supertest and a real HTTP server, against an
in-memory MongoDB 7.0.14 from mongodb-memory-server. They cover:

- deadline bursts and ties;
- idempotent replays and concurrent copies;
- WebSocket broadcasts and the background closer end to end;
- a regression test for the Socket.IO long-polling bug fixed in `4333b97`.

Measured locally on Node 24; CI runs the same suite on Node 20. `src/main.ts`, the process entry point, is
excluded from coverage.

## 8. CI pipeline duration

```bash
scripts/ci_duration.sh
```

| Run | Caches | Wall clock | Result |
|---|---|---|---|
| First push (`194f72e`) | cold | 53 s | success |
| Docs push (`23995d5`) | npm and MongoDB binary caches restored | 46 s | success |

The workflow runs two jobs in parallel:

- **api:** `npm ci`, typecheck, build, and the 60 tests with coverage on an in-memory MongoDB 7.0.14 binary.
- **web:** `npm ci` and the production build.
