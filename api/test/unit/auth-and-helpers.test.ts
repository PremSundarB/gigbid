import jwt from 'jsonwebtoken';
import { Types } from 'mongoose';
import { loadConfig } from '../../src/config';
import { AuthService } from '../../src/services/auth.service';
import { requestHash } from '../../src/services/idempotency.service';
import { toSummary } from '../../src/services/project-view';

const SECRET = 'unit-secret-unit-secret-unit-secret-1234';

describe('loadConfig', () => {
  it('applies defaults and refuses a short JWT secret', () => {
    expect(loadConfig({ JWT_SECRET: SECRET }).BID_RATE_LIMIT_PER_MINUTE).toBe(30);
    expect(() => loadConfig({ JWT_SECRET: 'short' })).toThrow(/at least 32/);
  });
});

describe('AuthService.verify', () => {
  const auth = new AuthService(loadConfig({ JWT_SECRET: SECRET }));

  it('accepts a valid token and returns id and role', () => {
    const token = jwt.sign({ role: 'SELLER' }, SECRET, { subject: 'user-1', expiresIn: 60 });
    expect(auth.verify(token)).toEqual({ id: 'user-1', role: 'SELLER' });
  });

  it('rejects expired, foreign-signed and alg=none tokens', () => {
    const expired = jwt.sign({ role: 'SELLER', exp: Math.floor(Date.now() / 1000) - 10 }, SECRET, { subject: 'u' });
    const foreign = jwt.sign({ role: 'SELLER' }, 'another-secret-another-secret-another-12', { subject: 'u' });
    const encode = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url');
    const unsigned = `${encode({ alg: 'none', typ: 'JWT' })}.${encode({ sub: 'u', role: 'SELLER' })}.`;
    expect(auth.verify(expired)).toBeNull();
    expect(auth.verify(foreign)).toBeNull();
    expect(auth.verify(unsigned)).toBeNull();
  });
});

describe('requestHash', () => {
  it('is stable for the same request and differs when the body changes', () => {
    const a = requestHash('POST', '/api/bids', { projectId: 'p', amountCents: 100 });
    expect(requestHash('POST', '/api/bids', { projectId: 'p', amountCents: 100 })).toBe(a);
    expect(requestHash('POST', '/api/bids', { projectId: 'p', amountCents: 101 })).not.toBe(a);
  });
});

describe('toSummary', () => {
  it('serializes ids and dates and hides nothing sensitive', () => {
    const id = new Types.ObjectId();
    const bidId = new Types.ObjectId();
    const freelancerId = new Types.ObjectId();
    const summary = toSummary({
      _id: id,
      status: 'CLOSED',
      deadline: new Date('2026-07-01T00:00:00Z'),
      bidCount: 3,
      lowestBidCents: 900,
      winner: { bidId, freelancerId, amountCents: 900 },
    });
    expect(summary).toEqual({
      projectId: id.toString(),
      status: 'CLOSED',
      deadline: '2026-07-01T00:00:00.000Z',
      bidCount: 3,
      lowestBidCents: 900,
      winner: { bidId: bidId.toString(), freelancerId: freelancerId.toString(), amountCents: 900 },
    });
  });
});
