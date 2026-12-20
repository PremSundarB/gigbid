import { InferSchemaType, Schema, Types, model } from 'mongoose';

export const PROJECT_STATUSES = ['OPEN', 'CLOSED'] as const;

/**
 * Bids are embedded in their project. That is the key design choice: accepting a bid and closing the
 * auction are both single-document updates, which MongoDB applies atomically and in order, so a bid can
 * never slip in after the closing update has picked the winner. Money is stored as integer cents.
 */
const bidSchema = new Schema({
  freelancerId: { type: Schema.Types.ObjectId, required: true },
  amountCents: { type: Number, required: true },
  message: { type: String, default: '' },
  placedAt: { type: Date, required: true },
  amountSetAt: { type: Date, required: true },
  updatedAt: { type: Date, required: true },
});

const winnerSchema = new Schema(
  {
    bidId: { type: Schema.Types.ObjectId, required: true },
    freelancerId: { type: Schema.Types.ObjectId, required: true },
    amountCents: { type: Number, required: true },
  },
  { _id: false },
);

const projectSchema = new Schema(
  {
    sellerId: { type: Schema.Types.ObjectId, required: true },
    title: { type: String, required: true, trim: true },
    requirements: { type: String, required: true },
    budgetMinCents: { type: Number, required: true },
    budgetMaxCents: { type: Number, required: true },
    deadline: { type: Date, required: true },
    status: { type: String, enum: PROJECT_STATUSES, default: 'OPEN' },
    bids: { type: [bidSchema], default: [] },
    bidCount: { type: Number, default: 0 },
    lowestBidCents: { type: Number, default: null },
    winner: { type: winnerSchema, default: null },
    closedAt: { type: Date, default: null },
  },
  { timestamps: true },
);

// Indexes follow the ESR rule (Equality, Sort, Range); measured by api/bench/index-benchmark.ts.
// Each browse index holds the full sort key, including the _id tie-breaker, right after status. MongoDB can then
// walk the index in order and stop after one page instead of sorting every open project in memory. The fields
// after the sort key are filtered inside the index, so non-matching projects are skipped without a fetch.
// Browse by soonest deadline, optionally filtered by budget; also the closer's due query.
projectSchema.index(
  { status: 1, deadline: 1, _id: 1, budgetMaxCents: 1, budgetMinCents: 1 },
  { name: 'browse_by_deadline' },
);
// Browse newest first.
projectSchema.index({ status: 1, createdAt: -1, _id: -1, deadline: 1 }, { name: 'browse_newest' });
// Browse by highest budget.
projectSchema.index({ status: 1, budgetMaxCents: -1, _id: 1, deadline: 1 }, { name: 'browse_by_budget' });
// "My projects" for a seller.
projectSchema.index({ sellerId: 1, createdAt: -1 }, { name: 'seller_projects' });
// "My bids" for a freelancer (multikey index on the embedded array).
projectSchema.index({ 'bids.freelancerId': 1 }, { name: 'freelancer_bids' });
// PATCH /bids/:bidId finds the project that holds a bid.
projectSchema.index({ 'bids._id': 1 }, { name: 'bid_lookup' });

export type ProjectDoc = InferSchemaType<typeof projectSchema> & { _id: Types.ObjectId };
export type BidDoc = ProjectDoc['bids'][number] & { _id: Types.ObjectId };
export const Project = model('Project', projectSchema);
