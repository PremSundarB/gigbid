import { rejectionReason, RejectionContext } from '../../src/services/bid-rules';

const NOW = new Date('2026-07-01T12:00:00Z');
const base = (overrides: Partial<NonNullable<RejectionContext['project']>> = {},
  ctx: Partial<RejectionContext> = {}): RejectionContext => ({
  project: {
    sellerId: 'seller-1',
    status: 'OPEN',
    deadline: new Date('2026-07-01T13:00:00Z'),
    budgetMaxCents: 10_000,
    ownBid: false,
    ...overrides,
  },
  freelancerId: 'freelancer-1',
  amountCents: 5_000,
  now: NOW,
  mode: 'create',
  ...ctx,
});

describe('rejectionReason', () => {
  it('reports a missing project or bid as 404', () => {
    expect(rejectionReason({ ...base(), project: null }).status).toBe(404);
    expect(rejectionReason({ ...base(), project: null, mode: 'update' }).message).toBe('Bid not found');
  });

  it('forbids bidding on your own project', () => {
    expect(rejectionReason(base({ sellerId: 'freelancer-1' })).code).toBe('OWN_PROJECT');
  });

  it('treats a closed project or a passed deadline as closed bidding', () => {
    expect(rejectionReason(base({ status: 'CLOSED' })).code).toBe('BIDDING_CLOSED');
    expect(rejectionReason(base({ deadline: NOW })).code).toBe('BIDDING_CLOSED');
  });

  it('rejects bids above the maximum budget', () => {
    expect(rejectionReason(base({}, { amountCents: 10_001 })).code).toBe('BID_ABOVE_BUDGET');
  });

  it('rejects a second bid from the same freelancer', () => {
    expect(rejectionReason(base({ ownBid: true })).code).toBe('BID_EXISTS');
  });

  it('rejects updating a bid you do not own', () => {
    expect(rejectionReason(base({ ownBid: false }, { mode: 'update' })).code).toBe('NOT_FOUND');
  });

  it('falls back to a retryable conflict when every rule passes on re-read', () => {
    const error = rejectionReason(base({ ownBid: true }, { mode: 'update' }));
    expect(error.status).toBe(409);
    expect(error.code).toBe('BID_CONFLICT');
  });
});
