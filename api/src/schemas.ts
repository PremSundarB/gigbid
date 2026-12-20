import { isValidObjectId } from 'mongoose';
import { z } from 'zod';
import { ROLES } from './models/user.model';

const objectId = z.string().refine(isValidObjectId, 'must be a valid id');
const cents = z.number().int('must be whole cents').positive().max(100_000_000_00);

export const registerSchema = z.object({
  name: z.string().trim().min(1).max(100),
  email: z.email().max(254),
  password: z.string().min(8).max(72),
  role: z.enum(ROLES),
});

export const loginSchema = z.object({
  email: z.email(),
  password: z.string().min(1),
});

/**
 * Deadlines must carry a timezone (e.g. 2026-07-01T17:00:00Z or ...+05:30). The server converts to UTC and
 * stores a Date, so "17:00 in Mumbai" and "11:30Z" are the same instant everywhere.
 */
export const createProjectSchema = z
  .object({
    title: z.string().trim().min(3).max(120),
    requirements: z.string().trim().min(1).max(5000),
    budgetMinCents: cents,
    budgetMaxCents: cents,
    deadline: z.iso.datetime({ offset: true }).transform((value) => new Date(value)),
  })
  .refine((p) => p.budgetMinCents <= p.budgetMaxCents, {
    path: ['budgetMaxCents'],
    message: 'must be greater than or equal to budgetMinCents',
  });

export const SORTS = { deadline: 'soonest deadline', newest: 'newest first', budget: 'highest budget' } as const;

export const browseQuerySchema = z
  .object({
    minBudgetCents: z.coerce.number().int().nonnegative().optional(),
    maxBudgetCents: z.coerce.number().int().positive().optional(),
    sort: z.enum(Object.keys(SORTS) as [keyof typeof SORTS]).default('deadline'),
    page: z.coerce.number().int().min(1).default(1),
    limit: z.coerce.number().int().min(1).max(100).default(20),
  })
  .refine((q) => q.minBudgetCents === undefined || q.maxBudgetCents === undefined
    || q.minBudgetCents <= q.maxBudgetCents, { path: ['maxBudgetCents'], message: 'must be >= minBudgetCents' });

export const idParamsSchema = z.object({ id: objectId });

export const placeBidSchema = z.object({
  projectId: objectId,
  amountCents: cents,
  message: z.string().trim().max(2000).default(''),
});

export const updateBidSchema = z.object({
  amountCents: cents,
  message: z.string().trim().max(2000).default(''),
});

export const idempotencyKeySchema = z.string().min(8).max(100);

export type RegisterInput = z.infer<typeof registerSchema>;
export type LoginInput = z.infer<typeof loginSchema>;
export type CreateProjectInput = z.infer<typeof createProjectSchema>;
export type BrowseQuery = z.infer<typeof browseQuerySchema>;
export type PlaceBidInput = z.infer<typeof placeBidSchema>;
export type UpdateBidInput = z.infer<typeof updateBidSchema>;
