import { randomUUID } from 'node:crypto';
import { Express } from 'express';
import mongoose from 'mongoose';
import request from 'supertest';
import { createApp } from '../../src/app';
import { Config, loadConfig } from '../../src/config';
import { AuctionEvents, ProjectUpdate } from '../../src/realtime/auction-events';

export class RecordingEvents implements AuctionEvents {
  readonly accepted: ProjectUpdate[] = [];
  readonly closed: ProjectUpdate[] = [];
  bidAccepted(update: ProjectUpdate) {
    this.accepted.push(update);
  }
  auctionClosed(update: ProjectUpdate) {
    this.closed.push(update);
  }
}

export function testConfig(overrides: Record<string, string> = {}): Config {
  return loadConfig({
    JWT_SECRET: 'test-secret-test-secret-test-secret-123',
    BCRYPT_ROUNDS: '4',
    BID_RATE_LIMIT_PER_MINUTE: '1000',
    MONGO_URL: process.env.MONGO_TEST_URI,
    ...overrides,
  });
}

/** Connects mongoose to a fresh database per test file and builds the app around a recording event sink. */
export async function connectTestDb(): Promise<void> {
  await mongoose.connect(`${process.env.MONGO_TEST_URI}gigbid-${randomUUID()}`);
  await Promise.all(Object.values(mongoose.models).map((model) => model.syncIndexes()));
}

export async function disconnectTestDb(): Promise<void> {
  await mongoose.connection.dropDatabase();
  await mongoose.disconnect();
}

export function buildApp(overrides: Record<string, string> = {}) {
  const events = new RecordingEvents();
  return { app: createApp(testConfig(overrides), events), events };
}

export interface TestUser {
  id: string;
  token: string;
}

export async function registerUser(app: Express, role: 'SELLER' | 'FREELANCER'): Promise<TestUser> {
  const res = await request(app).post('/api/auth/register').send({
    name: `${role} ${randomUUID().slice(0, 6)}`,
    email: `${randomUUID()}@example.com`,
    password: 'password-123',
    role,
  });
  expect(res.status).toBe(201);
  return { id: res.body.user.id, token: res.body.token };
}

export async function createProject(app: Express, seller: TestUser, deadlineInMs: number,
  overrides: Record<string, unknown> = {}): Promise<string> {
  const res = await request(app)
    .post('/api/projects')
    .set('Authorization', `Bearer ${seller.token}`)
    .send({
      title: 'Build a landing page',
      requirements: 'Responsive, two sections',
      budgetMinCents: 50_000,
      budgetMaxCents: 150_000,
      deadline: new Date(Date.now() + deadlineInMs).toISOString(),
      ...overrides,
    });
  expect(res.status).toBe(201);
  return res.body.projectId;
}

export function placeBid(app: Express, freelancer: TestUser, projectId: string, amountCents: number,
  key: string = randomUUID()) {
  return request(app)
    .post('/api/bids')
    .set('Authorization', `Bearer ${freelancer.token}`)
    .set('Idempotency-Key', key)
    .send({ projectId, amountCents, message: 'I can do it' });
}

export const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
