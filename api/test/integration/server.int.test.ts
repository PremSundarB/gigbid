import { randomUUID } from 'node:crypto';
import { AddressInfo } from 'node:net';
import mongoose from 'mongoose';
import { io as connect } from 'socket.io-client';
import { RunningServer, startServer } from '../../src/server';
import { testConfig } from '../support/test-app';

let server: RunningServer;
let base: string;

beforeAll(async () => {
  server = await startServer(testConfig({
    PORT: '0',
    MONGO_URL: `${process.env.MONGO_TEST_URI}gigbid-${randomUUID()}`,
    CLOSER_INTERVAL_MS: '100',
  }));
  base = `http://127.0.0.1:${(server.httpServer.address() as AddressInfo).port}`;
});

afterAll(async () => {
  await mongoose.connection.dropDatabase();
  await server.stop();
});

const post = async (path: string, body: object, token?: string, headers: Record<string, string> = {}) => {
  const res = await fetch(`${base}${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}), ...headers },
    body: JSON.stringify(body),
  });
  return { status: res.status, body: (await res.json()) as Record<string, any> };
};

const register = async (role: string) =>
  (await post('/api/auth/register', { name: role, email: `${randomUUID()}@example.com`, password: 'password-123', role })).body.token;

describe('running server end to end', () => {
  it('serves the Socket.IO long-polling handshake without Express also answering the request', async () => {
    const res = await fetch(`${base}/socket.io/?EIO=4&transport=polling`);
    expect(res.status).toBe(200);
    expect(await res.text()).toMatch(/^0\{"sid":/);
    const health = await fetch(`${base}/api/health`);
    expect(health.status).toBe(200);
  });

  it('the background closer ends the auction at its deadline and pushes the winner over WebSocket', async () => {
    const sellerToken = await register('SELLER');
    const freelancerToken = await register('FREELANCER');
    const project = await post('/api/projects', {
      title: 'E2E project', requirements: 'r', budgetMinCents: 100, budgetMaxCents: 10_000,
      deadline: new Date(Date.now() + 700).toISOString(),
    }, sellerToken);

    const socket = connect(base, { transports: ['websocket'] });
    await new Promise<void>((resolve) => socket.on('connect', () => resolve()));
    socket.emit('project:watch', project.body.projectId);
    const closed = new Promise<{ winner: { amountCents: number } }>((resolve) => socket.once('project:closed', resolve));

    const bid = await post('/api/bids', { projectId: project.body.projectId, amountCents: 4_200 }, freelancerToken,
      { 'Idempotency-Key': randomUUID() });
    expect(bid.status).toBe(201);

    expect((await closed).winner.amountCents).toBe(4_200);
    socket.disconnect();
  });
});
