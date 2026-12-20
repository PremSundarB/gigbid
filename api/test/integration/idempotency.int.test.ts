import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { Project } from '../../src/models/project.model';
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

const bidsOn = async (projectId: string) => (await Project.findById(projectId).lean())!.bids.length;

describe('Idempotency-Key on POST /api/bids', () => {
  it('replays the original 201 for a retry instead of failing or duplicating', async () => {
    const projectId = await createProject(app, seller, HOUR);
    const key = randomUUID();

    const first = await placeBid(app, freelancer, projectId, 100_000, key);
    const retry = await placeBid(app, freelancer, projectId, 100_000, key);

    expect(first.status).toBe(201);
    expect(retry.status).toBe(201);
    expect(retry.headers['idempotent-replayed']).toBe('true');
    expect(retry.body).toEqual(first.body);
    expect(await bidsOn(projectId)).toBe(1);
  });

  it('without the same key, the retry is a conflict (which is why clients should send one)', async () => {
    const projectId = await createProject(app, seller, HOUR);
    await placeBid(app, freelancer, projectId, 100_000);
    expect((await placeBid(app, freelancer, projectId, 100_000)).status).toBe(409);
  });

  it('creates exactly one bid when the same request races in parallel', async () => {
    const projectId = await createProject(app, seller, HOUR);
    const key = randomUUID();

    const responses = await Promise.all(Array.from({ length: 10 }, () => placeBid(app, freelancer, projectId, 95_000, key)));

    const created = responses.filter((r) => r.status === 201 && r.headers['idempotent-replayed'] === undefined);
    expect(created).toHaveLength(1);
    expect(responses.every((r) => r.status === 201 || r.body.error?.code === 'REQUEST_IN_PROGRESS')).toBe(true);
    expect(await bidsOn(projectId)).toBe(1);
  });

  it('rejects reusing a key for a different request', async () => {
    const projectId = await createProject(app, seller, HOUR);
    const key = randomUUID();
    await placeBid(app, freelancer, projectId, 100_000, key);

    const reused = await placeBid(app, freelancer, projectId, 90_000, key);

    expect(reused.status).toBe(422);
    expect(reused.body.error.code).toBe('IDEMPOTENCY_KEY_REUSED');
  });

  it('stores client errors so a retry gets the same answer', async () => {
    const projectId = await createProject(app, seller, HOUR);
    const key = randomUUID();

    const first = await placeBid(app, freelancer, projectId, 999_999_99, key);
    const retry = await placeBid(app, freelancer, projectId, 999_999_99, key);

    expect(first.status).toBe(422);
    expect(retry.status).toBe(422);
    expect(retry.body).toEqual(first.body);
  });

  it('scopes keys per user', async () => {
    const projectId = await createProject(app, seller, HOUR);
    const other = await registerUser(app, 'FREELANCER');
    const key = randomUUID();

    await placeBid(app, freelancer, projectId, 100_000, key);
    const otherUser = await request(app).post('/api/bids').set('Authorization', `Bearer ${other.token}`)
      .set('Idempotency-Key', key).send({ projectId, amountCents: 100_000, message: 'I can do it' });

    expect(otherUser.status).toBe(201);
    expect(await bidsOn(projectId)).toBe(2);
  });
});
