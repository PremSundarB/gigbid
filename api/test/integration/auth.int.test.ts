import request from 'supertest';
import { buildApp, connectTestDb, disconnectTestDb } from '../support/test-app';

const { app } = buildApp();

beforeAll(connectTestDb);
afterAll(disconnectTestDb);

describe('auth', () => {
  const account = { name: 'Ada', email: 'Ada@Example.com', password: 'password-123', role: 'FREELANCER' };

  it('registers, then logs in case-insensitively', async () => {
    const registered = await request(app).post('/api/auth/register').send(account);
    expect(registered.status).toBe(201);
    expect(registered.body.user).toMatchObject({ email: 'ada@example.com', role: 'FREELANCER' });
    expect(registered.body.user.passwordHash).toBeUndefined();

    const login = await request(app).post('/api/auth/login').send({ email: 'ADA@example.com', password: 'password-123' });
    expect(login.status).toBe(200);
    expect(typeof login.body.token).toBe('string');
  });

  it('rejects a duplicate email with 409', async () => {
    const res = await request(app).post('/api/auth/register').send(account);
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('EMAIL_TAKEN');
  });

  it('gives the same 401 for an unknown email and a wrong password', async () => {
    const unknown = await request(app).post('/api/auth/login').send({ email: 'nobody@example.com', password: 'x' });
    const wrong = await request(app).post('/api/auth/login').send({ email: account.email, password: 'wrong-pass' });
    expect(unknown.status).toBe(401);
    expect(wrong.body).toEqual(unknown.body);
  });

  it('lists every validation problem in one response', async () => {
    const res = await request(app).post('/api/auth/register').send({ name: '', email: 'bad', password: 'short', role: 'ADMIN' });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_FAILED');
    expect(res.body.error.details.map((d: { path: string }) => d.path).sort())
      .toEqual(['email', 'name', 'password', 'role']);
  });

  it('returns JSON errors for malformed bodies and unknown routes', async () => {
    const malformed = await request(app).post('/api/auth/login').set('Content-Type', 'application/json').send('{oops');
    expect(malformed.status).toBe(400);
    expect(malformed.body.error.code).toBe('MALFORMED_JSON');
    const missing = await request(app).get('/api/nothing-here');
    expect(missing.status).toBe(404);
    expect(missing.body.error.code).toBe('NOT_FOUND');
  });

  it('serves health and the OpenAPI document', async () => {
    expect((await request(app).get('/api/health')).body).toEqual({ status: 'ok' });
    const spec = await request(app).get('/api/openapi.json');
    expect(spec.body.paths['/api/bids'].post.parameters[0].name).toBe('Idempotency-Key');
  });
});
