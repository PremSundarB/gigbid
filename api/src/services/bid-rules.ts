import { AppError } from '../errors';

export interface RejectionContext {
  project: {
    sellerId: { toString(): string };
    status: string;
    deadline: Date;
    budgetMaxCents: number;
    ownBid: boolean;
  } | null;
  freelancerId: string;
  amountCents: number;
  now: Date;
  mode: 'create' | 'update';
}

/**
 * The atomic update only says "no document matched". This explains why, in a fixed order, so the
 * client gets a precise error. It is pure (no I/O), so every rule is unit tested directly.
 */
export function rejectionReason(ctx: RejectionContext): AppError {
  const { project } = ctx;
  if (!project) {
    return new AppError(404, 'NOT_FOUND', ctx.mode === 'create' ? 'Project not found' : 'Bid not found');
  }
  if (project.sellerId.toString() === ctx.freelancerId) {
    return new AppError(403, 'OWN_PROJECT', 'You cannot bid on your own project');
  }
  if (project.status !== 'OPEN' || project.deadline.getTime() <= ctx.now.getTime()) {
    return new AppError(409, 'BIDDING_CLOSED', 'Bidding for this project has closed');
  }
  if (ctx.amountCents > project.budgetMaxCents) {
    return new AppError(422, 'BID_ABOVE_BUDGET', 'Bid exceeds the project maximum budget');
  }
  if (ctx.mode === 'create' && project.ownBid) {
    return new AppError(409, 'BID_EXISTS', 'You already bid on this project; update your bid instead');
  }
  if (ctx.mode === 'update' && !project.ownBid) {
    return new AppError(404, 'NOT_FOUND', 'Bid not found');
  }
  // Every rule passed on re-read, so the state changed between the update and the read (e.g. the deadline
  // passed by the database clock a moment before the application clock). The client may retry.
  return new AppError(409, 'BID_CONFLICT', 'The bid could not be applied; please retry');
}
