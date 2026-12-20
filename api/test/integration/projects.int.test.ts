import request from 'supertest';
import {
  buildApp, connectTestDb, createProject, disconnectTestDb, placeBid, registerUser, TestUser,
} from '../support/test-app';

const { app } = buildApp();
const HOUR = 60 * 60 * 1000;
let seller: TestUser;
let freelancer: TestUser;

beforeAll(async () => {
  await connectTestDb();
  seller = await registerUser(app, 'SELLER');
  freelancer = await registerUser(app, 'FREELANCER');
});
afterAll(disconnectTestDb);

describe('posting projects', () => {
  it('lets sellers post and stores the deadline in UTC', async () => {
    const res = await request(app).post('/api/projects').set('Authorization', `Bearer ${seller.token}`).send({
      title: 'Mobile app', requirements: 'iOS + Android', budgetMinCents: 100_000, budgetMaxCents: 500_000,
      deadline: '2099-01-01T09:00:00-08:00',
    });
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({ status: 'OPEN', bidCount: 0, lowestBidCents: null, biddingOpen: true,
      deadline: '2099-01-01T17:00:00.000Z', sellerId: seller.id });
  });

  it('requires a signed-in seller', async () => {
    const body = { title: 'X project', requirements: 'r', budgetMinCents: 1, budgetMaxCents: 2, deadline: '2099-01-01T00:00:00Z' };
    expect((await request(app).post('/api/projects').send(body)).status).toBe(401);
    const asFreelancer = await request(app).post('/api/projects').set('Authorization', `Bearer ${freelancer.token}`).send(body);
    expect(asFreelancer.status).toBe(403);
  });

  it('rejects deadlines in the past', async () => {
    const res = await request(app).post('/api/projects').set('Authorization', `Bearer ${seller.token}`).send({
      title: 'Too late', requirements: 'r', budgetMinCents: 1, budgetMaxCents: 2, deadline: '2001-01-01T00:00:00Z',
    });
    expect(res.status).toBe(400);
    expect(res.body.error.details[0].path).toBe('deadline');
  });
});

describe('browsing', () => {
  let soon: string;
  let later: string;
  let cheap: string;

  beforeAll(async () => {
    soon = await createProject(app, seller, 1 * HOUR, { budgetMinCents: 200_000, budgetMaxCents: 300_000 });
    later = await createProject(app, seller, 5 * HOUR, { budgetMinCents: 400_000, budgetMaxCents: 900_000 });
    cheap = await createProject(app, seller, 3 * HOUR, { budgetMinCents: 1_000, budgetMaxCents: 5_000 });
  });

  const ids = (body: { items: Array<{ projectId: string }> }) => body.items.map((p) => p.projectId);

  it('sorts by soonest deadline by default and excludes bids from the list', async () => {
    const res = await request(app).get('/api/projects?limit=100');
    const order = ids(res.body).filter((id) => [soon, later, cheap].includes(id));
    expect(order).toEqual([soon, cheap, later]);
    expect(res.body.items[0].bids).toBeUndefined();
  });

  it('filters by overlapping budget range', async () => {
    const res = await request(app).get('/api/projects?minBudgetCents=250000&maxBudgetCents=450000&limit=100');
    expect(ids(res.body)).toEqual(expect.arrayContaining([soon, later]));
    expect(ids(res.body)).not.toContain(cheap);
  });

  it('sorts by highest budget and paginates', async () => {
    const page1 = await request(app).get('/api/projects?sort=budget&limit=1');
    const page2 = await request(app).get('/api/projects?sort=budget&limit=1&page=2');
    expect(page1.body.total).toBeGreaterThanOrEqual(3);
    expect(page1.body.items[0].budgetMaxCents).toBeGreaterThanOrEqual(page2.body.items[0].budgetMaxCents);
  });

  it('rejects invalid query parameters', async () => {
    expect((await request(app).get('/api/projects?limit=0')).status).toBe(400);
  });
});

describe('viewing a project', () => {
  it('shows a freelancer their own bid, hides other bids, and gives the seller the full list', async () => {
    const projectId = await createProject(app, seller, 1 * HOUR);
    const other = await registerUser(app, 'FREELANCER');
    await placeBid(app, freelancer, projectId, 90_000);
    await placeBid(app, other, projectId, 80_000);

    const mine = await request(app).get(`/api/projects/${projectId}`).set('Authorization', `Bearer ${freelancer.token}`);
    expect(mine.body.myBid.amountCents).toBe(90_000);
    expect(mine.body.lowestBidCents).toBe(80_000);
    expect(mine.body.bidCount).toBe(2);
    expect(mine.body.bids).toBeUndefined();

    const anonymous = await request(app).get(`/api/projects/${projectId}`);
    expect(anonymous.body.myBid).toBeNull();

    const all = await request(app).get(`/api/projects/${projectId}/bids`).set('Authorization', `Bearer ${seller.token}`);
    expect(all.body.map((b: { amountCents: number }) => b.amountCents)).toEqual([80_000, 90_000]);

    const otherSeller = await registerUser(app, 'SELLER');
    const denied = await request(app).get(`/api/projects/${projectId}/bids`).set('Authorization', `Bearer ${otherSeller.token}`);
    expect(denied.status).toBe(403);
  });

  it('returns 404 for unknown and 400 for malformed ids', async () => {
    expect((await request(app).get('/api/projects/65f000000000000000000000')).status).toBe(404);
    expect((await request(app).get('/api/projects/not-an-id')).status).toBe(400);
    const res = await request(app).get('/api/projects/65f000000000000000000000/bids').set('Authorization', `Bearer ${seller.token}`);
    expect(res.status).toBe(404);
  });
});
