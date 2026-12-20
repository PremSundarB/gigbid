import { browseQuerySchema, createProjectSchema, placeBidSchema } from '../../src/schemas';

const project = {
  title: 'Logo design',
  requirements: 'Vector logo',
  budgetMinCents: 10_000,
  budgetMaxCents: 20_000,
  deadline: '2026-07-01T17:00:00+05:30',
};

describe('createProjectSchema', () => {
  it('converts a deadline with a timezone offset to the same UTC instant', () => {
    const parsed = createProjectSchema.parse(project);
    expect(parsed.deadline.toISOString()).toBe('2026-07-01T11:30:00.000Z');
  });

  it('rejects deadlines without a timezone, since their instant would be ambiguous', () => {
    expect(createProjectSchema.safeParse({ ...project, deadline: '2026-07-01T17:00:00' }).success).toBe(false);
  });

  it('requires budgetMin <= budgetMax and whole cents', () => {
    const inverted = createProjectSchema.safeParse({ ...project, budgetMinCents: 30_000 });
    expect(inverted.success).toBe(false);
    expect(inverted.error?.issues[0].path).toEqual(['budgetMaxCents']);
    expect(createProjectSchema.safeParse({ ...project, budgetMinCents: 100.5 }).success).toBe(false);
  });
});

describe('placeBidSchema', () => {
  it('rejects non-positive or fractional amounts and bad ids', () => {
    const id = '65f000000000000000000001';
    expect(placeBidSchema.safeParse({ projectId: id, amountCents: 0 }).success).toBe(false);
    expect(placeBidSchema.safeParse({ projectId: id, amountCents: 9.99 }).success).toBe(false);
    expect(placeBidSchema.safeParse({ projectId: 'nope', amountCents: 100 }).success).toBe(false);
    expect(placeBidSchema.parse({ projectId: id, amountCents: 100 }).message).toBe('');
  });
});

describe('browseQuerySchema', () => {
  it('coerces query strings and applies defaults', () => {
    expect(browseQuerySchema.parse({ page: '2', minBudgetCents: '500' }))
      .toEqual({ page: 2, limit: 20, sort: 'deadline', minBudgetCents: 500 });
  });

  it('bounds limit and validates the budget range', () => {
    expect(browseQuerySchema.safeParse({ limit: '101' }).success).toBe(false);
    expect(browseQuerySchema.safeParse({ minBudgetCents: '900', maxBudgetCents: '100' }).success).toBe(false);
    expect(browseQuerySchema.safeParse({ sort: 'random' }).success).toBe(false);
  });
});
