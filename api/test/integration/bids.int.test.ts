import { randomUUID } from 'node:crypto';
import request from 'supertest';
import {
  buildApp, connectTestDb, createProject, disconnectTestDb, placeBid, registerUser, sleep, TestUser,
} from '../support/test-app';

const { app, events } = buildApp();
const HOUR = 60 * 60 * 1000;
let seller: TestUser;
let alice: TestUser;
let bob: TestUser;

beforeAll(async () => {
  await connectTestDb();
  seller = await registerUser(app, 'SELLER');
  alice = await registerUser(app, 'FREELANCER');
  bob = await registerUser(app, 'FREELANCER');
});
afterAll(disconnectTestDb);

describe('placing bids', () => {
  it('accepts a bid, updates the summary atomically and emits a real-time update', async () => {
    const projectId = await createProject(app, seller, HOUR);

    const res = await placeBid(app, alice, projectId, 120_000);

    expect(res.status).toBe(201);
    expect(res.body.bid).toMatchObject({ projectId, freelancerId: alice.id, amountCents: 120_000 });
    expect(res.body.bid.placedAt).toBe(res.body.bid.amountSetAt);
    expect(res.body.project).toMatchObject({ bidCount: 1, lowestBidCents: 120_000, status: 'OPEN' });
    expect(events.accepted.at(-1)).toMatchObject({ projectId, bidCount: 1, lowestBidCents: 120_000 });
  });

  it('allows only one bid per freelancer per project', async () => {
    const projectId = await createProject(app, seller, HOUR);
    await placeBid(app, alice, projectId, 100_000);

    const second = await placeBid(app, alice, projectId, 90_000);

    expect(second.status).toBe(409);
    expect(second.body.error.code).toBe('BID_EXISTS');
  });

  it('rejects bids above the budget, from sellers, and on unknown projects', async () => {
    const projectId = await createProject(app, seller, HOUR);
    expect((await placeBid(app, alice, projectId, 150_001)).body.error.code).toBe('BID_ABOVE_BUDGET');
    expect((await placeBid(app, seller, projectId, 100_000)).status).toBe(403);
    expect((await placeBid(app, alice, '65f000000000000000000000', 100)).status).toBe(404);
  });

  it('requires an Idempotency-Key header', async () => {
    const projectId = await createProject(app, seller, HOUR);
    const res = await request(app).post('/api/bids').set('Authorization', `Bearer ${alice.token}`)
      .send({ projectId, amountCents: 100 });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('IDEMPOTENCY_KEY_REQUIRED');
  });

  it('treats message text as data even if it looks like a Mongo operator', async () => {
    const projectId = await createProject(app, seller, HOUR);
    const res = await request(app).post('/api/bids').set('Authorization', `Bearer ${alice.token}`)
      .set('Idempotency-Key', randomUUID()).send({ projectId, amountCents: 100_000, message: '$bids' });
    expect(res.status).toBe(201);
    expect(res.body.bid.message).toBe('$bids');
  });
});

describe('updating bids', () => {
  it('lets the owner change their bid; amountSetAt moves only when the amount changes', async () => {
    const projectId = await createProject(app, seller, HOUR);
    const placed = (await placeBid(app, alice, projectId, 100_000)).body.bid;
    await sleep(5);

    const sameAmount = await request(app).patch(`/api/bids/${placed.id}`).set('Authorization', `Bearer ${alice.token}`)
      .send({ amountCents: 100_000, message: 'updated message' });
    const lower = await request(app).patch(`/api/bids/${placed.id}`).set('Authorization', `Bearer ${alice.token}`)
      .send({ amountCents: 80_000 });

    expect(sameAmount.status).toBe(200);
    expect(sameAmount.body.bid.amountSetAt).toBe(placed.amountSetAt);
    expect(sameAmount.body.bid.message).toBe('updated message');
    expect(lower.body.bid.amountSetAt > placed.amountSetAt).toBe(true);
    expect(lower.body.project).toMatchObject({ bidCount: 1, lowestBidCents: 80_000 });
  });

  it("recomputes the lowest bid when the lowest bidder raises their bid", async () => {
    const projectId = await createProject(app, seller, HOUR);
    const lowBid = (await placeBid(app, alice, projectId, 50_000)).body.bid;
    await placeBid(app, bob, projectId, 70_000);

    const raised = await request(app).patch(`/api/bids/${lowBid.id}`).set('Authorization', `Bearer ${alice.token}`)
      .send({ amountCents: 90_000 });

    expect(raised.body.project.lowestBidCents).toBe(70_000);
  });

  it("does not let a freelancer touch someone else's bid", async () => {
    const projectId = await createProject(app, seller, HOUR);
    const bobBid = (await placeBid(app, bob, projectId, 100_000)).body.bid;

    const res = await request(app).patch(`/api/bids/${bobBid.id}`).set('Authorization', `Bearer ${alice.token}`)
      .send({ amountCents: 1 });

    expect(res.status).toBe(404);
  });

  it('lists my bids with their project summary', async () => {
    const res = await request(app).get('/api/bids/mine').set('Authorization', `Bearer ${bob.token}`);
    expect(res.status).toBe(200);
    expect(res.body.length).toBeGreaterThan(0);
    expect(res.body.every((entry: { bid: { freelancerId: string } }) => entry.bid.freelancerId === bob.id)).toBe(true);
  });
});

describe('deadline', () => {
  it('rejects new bids and updates once the deadline has passed, before the closer runs', async () => {
    const projectId = await createProject(app, seller, 600);
    const bid = (await placeBid(app, alice, projectId, 100_000)).body.bid;
    await sleep(700);

    const late = await placeBid(app, bob, projectId, 90_000);
    const lateUpdate = await request(app).patch(`/api/bids/${bid.id}`).set('Authorization', `Bearer ${alice.token}`)
      .send({ amountCents: 1_000 });

    expect(late.status).toBe(409);
    expect(late.body.error.code).toBe('BIDDING_CLOSED');
    expect(lateUpdate.body.error.code).toBe('BIDDING_CLOSED');
    const view = await request(app).get(`/api/projects/${projectId}`);
    expect(view.body).toMatchObject({ status: 'OPEN', biddingOpen: false, lowestBidCents: 100_000 });
  });
});

describe('rate limiting', () => {
  it('returns 429 after the per-user limit', async () => {
    const limited = buildApp({ BID_RATE_LIMIT_PER_MINUTE: '2' }).app;
    const projectId = await createProject(app, seller, HOUR);
    const statuses = [];
    for (let i = 0; i < 3; i++) {
      statuses.push((await placeBid(limited, alice, projectId, 100_000)).status);
    }
    expect(statuses[2]).toBe(429);
    const otherUser = await placeBid(limited, bob, projectId, 100_000);
    expect(otherUser.status).toBe(201);
  });
});
