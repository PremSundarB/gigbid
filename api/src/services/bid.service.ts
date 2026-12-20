import { Types } from 'mongoose';
import { AuctionEvents } from '../realtime/auction-events';
import { BidDoc, Project, ProjectDoc } from '../models/project.model';
import { PlaceBidInput, UpdateBidInput } from '../schemas';
import { rejectionReason } from './bid-rules';
import { ProjectSummary, SUMMARY_PROJECTION, toSummary } from './project-view';

export interface BidView {
  id: string;
  projectId: string;
  freelancerId: string;
  amountCents: number;
  message: string;
  placedAt: string;
  amountSetAt: string;
  updatedAt: string;
}

export interface BidResult {
  bid: BidView;
  project: ProjectSummary;
}

/** Wraps a user value so the aggregation pipeline treats it as data, never as a "$field" path or operator. */
const literal = (value: unknown) => ({ $literal: value });

/** Bidding is open only while status is OPEN and the database clock ($$NOW) is before the deadline. */
const BIDDING_OPEN = { status: 'OPEN', $expr: { $gt: ['$deadline', '$$NOW'] } };

/** Second pipeline stage shared by create and update: keep the denormalized summary in the same atomic write. */
const REFRESH_SUMMARY = {
  $set: {
    bidCount: { $size: '$bids' },
    lowestBidCents: { $min: '$bids.amountCents' },
    updatedAt: '$$NOW',
  },
};

export class BidService {
  constructor(private readonly events: AuctionEvents) {}

  /**
   * Places a new bid with ONE conditional findOneAndUpdate. The filter contains every rule (project open,
   * deadline in the future by the database clock, not the seller, within budget, no existing bid from this
   * freelancer), so the check and the write happen atomically. A read-then-write version would let the
   * deadline pass, or the auction close, between the read and the write.
   */
  async place(freelancerId: string, input: PlaceBidInput): Promise<BidResult> {
    const freelancer = new Types.ObjectId(freelancerId);
    const bidId = new Types.ObjectId();
    const updated = await Project.collection.findOneAndUpdate(
      {
        _id: new Types.ObjectId(input.projectId),
        ...BIDDING_OPEN,
        sellerId: { $ne: freelancer },
        budgetMaxCents: { $gte: input.amountCents },
        'bids.freelancerId': { $ne: freelancer },
      },
      [
        {
          $set: {
            bids: {
              $concatArrays: ['$bids', [{
                _id: literal(bidId),
                freelancerId: literal(freelancer),
                amountCents: literal(input.amountCents),
                message: literal(input.message),
                placedAt: '$$NOW',
                amountSetAt: '$$NOW',
                updatedAt: '$$NOW',
              }]],
            },
          },
        },
        REFRESH_SUMMARY,
      ],
      { returnDocument: 'after', projection: { ...SUMMARY_PROJECTION, bids: { $elemMatch: { _id: bidId } } } },
    );
    if (!updated) {
      throw await this.explain(input.projectId, null, freelancerId, input.amountCents, 'create');
    }
    return this.accepted(updated as unknown as ProjectDoc);
  }

  /** Updates the caller's own bid, under the same atomic deadline guard. amountSetAt changes only if the amount does. */
  async update(freelancerId: string, bidId: string, input: UpdateBidInput): Promise<BidResult> {
    const freelancer = new Types.ObjectId(freelancerId);
    const id = new Types.ObjectId(bidId);
    const updated = await Project.collection.findOneAndUpdate(
      {
        bids: { $elemMatch: { _id: id, freelancerId: freelancer } },
        ...BIDDING_OPEN,
        budgetMaxCents: { $gte: input.amountCents },
      },
      [
        {
          $set: {
            bids: {
              $map: {
                input: '$bids',
                as: 'bid',
                in: {
                  $cond: [
                    { $eq: ['$$bid._id', literal(id)] },
                    {
                      $mergeObjects: ['$$bid', {
                        amountCents: literal(input.amountCents),
                        message: literal(input.message),
                        updatedAt: '$$NOW',
                        amountSetAt: {
                          $cond: [{ $eq: ['$$bid.amountCents', literal(input.amountCents)] }, '$$bid.amountSetAt', '$$NOW'],
                        },
                      }],
                    },
                    '$$bid',
                  ],
                },
              },
            },
          },
        },
        REFRESH_SUMMARY,
      ],
      { returnDocument: 'after', projection: { ...SUMMARY_PROJECTION, bids: { $elemMatch: { _id: id } } } },
    );
    if (!updated) {
      throw await this.explain(null, bidId, freelancerId, input.amountCents, 'update');
    }
    return this.accepted(updated as unknown as ProjectDoc);
  }

  /** Bids a freelancer has placed, newest project first. */
  async listMine(freelancerId: string): Promise<Array<{ project: ProjectSummary & { title: string }; bid: BidView }>> {
    const freelancer = new Types.ObjectId(freelancerId);
    const projects = await Project.find({ 'bids.freelancerId': freelancer })
      .select({ ...SUMMARY_PROJECTION, title: 1, bids: { $elemMatch: { freelancerId: freelancer } } })
      .sort({ deadline: -1 })
      .limit(100)
      .lean<ProjectDoc[]>();
    return projects.map((project) => ({
      project: { ...toSummary(project), title: project.title },
      bid: toBidView(project._id, project.bids[0] as BidDoc),
    }));
  }

  private accepted(project: ProjectDoc): BidResult {
    const summary = toSummary(project);
    this.events.bidAccepted({ ...summary, acceptedAt: Date.now() });
    return { bid: toBidView(project._id, project.bids[0] as BidDoc), project: summary };
  }

  private async explain(projectId: string | null, bidId: string | null, freelancerId: string, amountCents: number,
    mode: 'create' | 'update') {
    const freelancer = new Types.ObjectId(freelancerId);
    const filter = projectId ? { _id: new Types.ObjectId(projectId) } : { 'bids._id': new Types.ObjectId(bidId!) };
    const ownBidFilter = mode === 'create'
      ? { freelancerId: freelancer }
      : { _id: new Types.ObjectId(bidId!), freelancerId: freelancer };
    const project = await Project.findOne(filter)
      .select({ sellerId: 1, status: 1, deadline: 1, budgetMaxCents: 1, bids: { $elemMatch: ownBidFilter } })
      .lean<ProjectDoc>();
    return rejectionReason({
      // $elemMatch omits the field entirely when nothing matches.
      project: project && { ...project, ownBid: (project.bids ?? []).length > 0 },
      freelancerId,
      amountCents,
      now: new Date(),
      mode,
    });
  }
}

export function toBidView(projectId: Types.ObjectId, bid: BidDoc): BidView {
  return {
    id: bid._id.toString(),
    projectId: projectId.toString(),
    freelancerId: bid.freelancerId.toString(),
    amountCents: bid.amountCents,
    message: bid.message ?? '',
    placedAt: bid.placedAt.toISOString(),
    amountSetAt: bid.amountSetAt.toISOString(),
    updatedAt: bid.updatedAt.toISOString(),
  };
}
