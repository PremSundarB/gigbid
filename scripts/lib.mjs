// Shared helpers for the measurement scripts. They run in a container on the compose network, so the script,
// the API and MongoDB all read the same (Docker VM) clock.
import { mkdirSync, writeFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';

export const API = process.env.API_URL ?? 'http://localhost:4000';
export const MONGO_URL = process.env.MONGO_URL ?? 'mongodb://localhost:27018/gigbid';

export const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export async function call(method, path, { token, body, headers = {} } = {}) {
  const res = await fetch(`${API}/api${path}`, {
    method,
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...headers,
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const raw = await res.text();
  return { status: res.status, raw, body: raw ? JSON.parse(raw) : null, replayed: res.headers.get('idempotent-replayed') === 'true' };
}

/** Runs async tasks with at most `limit` in flight. */
export async function inBatches(items, limit, task) {
  const results = new Array(items.length);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) {
      const index = next++;
      results[index] = await task(items[index], index);
    }
  }));
  return results;
}

export async function registerUsers(role, count) {
  return inBatches(Array.from({ length: count }), 20, async (_, i) => {
    const res = await call('POST', '/auth/register', {
      body: { name: `${role} ${i}`, email: `${role.toLowerCase()}-${randomUUID()}@example.com`, password: 'metrics-password', role },
    });
    if (res.status !== 201) throw new Error(`register failed: ${res.status} ${res.raw}`);
    return { token: res.body.token, id: res.body.user.id };
  });
}

export async function createProject(seller, deadline, budget = { min: 1_000, max: 10_000_000 }) {
  const res = await call('POST', '/projects', {
    token: seller.token,
    body: {
      title: 'Measurement project', requirements: 'Created by a measurement script.',
      budgetMinCents: budget.min, budgetMaxCents: budget.max, deadline: new Date(deadline).toISOString(),
    },
  });
  if (res.status !== 201) throw new Error(`create project failed: ${res.status} ${res.raw}`);
  return res.body.projectId;
}

export const placeBid = (freelancer, projectId, amountCents, key = randomUUID()) =>
  call('POST', '/bids', { token: freelancer.token, body: { projectId, amountCents }, headers: { 'Idempotency-Key': key } });

export const updateBid = (freelancer, bidId, amountCents) =>
  call('PATCH', `/bids/${bidId}`, { token: freelancer.token, body: { amountCents } });

/** Nearest-rank percentiles. */
export function percentiles(values) {
  const sorted = [...values].sort((a, b) => a - b);
  const at = (p) => sorted[Math.max(0, Math.ceil((p / 100) * sorted.length) - 1)];
  return { samples: sorted.length, p50: at(50), p95: at(95), p99: at(99), max: sorted[sorted.length - 1] };
}

export function writeResult(name, result) {
  mkdirSync('out', { recursive: true });
  const json = JSON.stringify({ date: new Date().toISOString(), ...result }, null, 2);
  writeFileSync(`out/${name}.json`, json);
  console.log(json);
}
