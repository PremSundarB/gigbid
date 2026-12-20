# Resume bullets: GigBid

Each number comes from [RESULTS.md](RESULTS.md) (measured 2026-12-20). Bullets lead with impact, then
say how; each is under 110 characters. Pick 3–4.

1. Built a real-time bidding marketplace that accepted 0 late bids across 15,000 bids racing the deadline
2. Prevented duplicate bids on client retries with idempotency keys: 0 duplicates across 2,000 requests
3. Chose the correct winner in 300 of 300 concurrent auctions, 206 with ties, via atomic MongoDB updates
4. Cut browse query time 98.5% (109 ms to 1.7 ms on 500k projects) by redesigning MongoDB compound indexes
5. Raised project-browse throughput 91% under k6 load (908 to 1,731 req/s) by removing an in-memory sort
6. Pushed live bid updates to 1,000 WebSocket clients at 25 ms p95 with 100% delivery via Socket.IO rooms
7. Sustained 1,479 bids/s at 41 ms p95 with zero errors on a single Node.js process in k6 load tests
8. Reached 97% line coverage with 60 Jest and Supertest tests on in-memory MongoDB in a 46-second CI run

**Tech stack line:**
Node.js, TypeScript, Express, MongoDB (Mongoose), Socket.IO, React, zod, JWT, Jest, Supertest,
mongodb-memory-server, Docker Compose, GitHub Actions, k6

## Context to have ready if asked

- **Bullet 1:** 5 runs of 3,000 requests (new bids and bid changes) spread over 800 ms around the
  deadline. Checked two ways: by the database write time and by the client's send time. 2,491 were
  accepted in time; 12,509 were rejected.
- **Bullet 2:** 400 bids, each sent 5 times with the same key, half one after another and half all at
  once. Every replay returned the original response byte for byte.
- **Bullet 3:** the expected winner (lowest amount; ties go to whoever set that amount first) was
  computed by the test script from its own request order, not from server data.
- **Bullet 4:** median page query time for the deadline-sorted browse, measured with
  `explain("executionStats")` before and after indexes. My first index design only reached −52.5%,
  because it lacked the sort's `_id` tie-breaker; adding it made the result −98.5%.
- **Bullet 5:** the same k6 test (50 users, 30 s) before and after that index fix.
- **Bullets 5–7** ran on one Apple M4 laptop, with k6, the API and MongoDB in Docker side by side and 50
  virtual users with no think time. The single Node process was the bottleneck: one core at 100%.
- **Bullet 6:** all 1,000 clients ran in one test process, so the latency is an upper bound.
- **Bullet 8:** a CI run with warm npm and MongoDB-binary caches (the first, cold run took 53 s); exact
  line coverage is 96.95%.
