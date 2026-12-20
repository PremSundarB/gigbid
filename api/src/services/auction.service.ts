import { Types } from 'mongoose';
import { Project, ProjectDoc } from '../models/project.model';
import { AuctionEvents } from '../realtime/auction-events';
import { ProjectSummary, SUMMARY_PROJECTION, toSummary } from './project-view';

/** Winner rule in one place: lowest amount, then the earliest time that amount was set, then bid id. */
const WINNER_ORDER = { amountCents: 1, amountSetAt: 1, _id: 1 } as const;
const BATCH = 100;

export class AuctionService {
  constructor(private readonly events: AuctionEvents) {}

  /**
   * Closes every OPEN project whose deadline has passed. Safe to run on many servers at once: each close is a
   * conditional update, so exactly one caller flips a given project to CLOSED and announces it.
   */
  async closeDueProjects(): Promise<ProjectSummary[]> {
    const due = await Project.find({ status: 'OPEN', deadline: { $lte: new Date() } })
      .select({ _id: 1 })
      .sort({ deadline: 1 })
      .limit(BATCH)
      .lean<Array<{ _id: Types.ObjectId }>>();
    const closed: ProjectSummary[] = [];
    for (const { _id } of due) {
      const summary = await this.close(_id);
      if (summary) {
        closed.push(summary);
      }
    }
    return closed;
  }

  /**
   * One atomic update: re-checks OPEN and deadline <= database time, sets CLOSED, and picks the winner from
   * the embedded bids in the same write. Bid updates also require OPEN, so after this write no bid can change.
   */
  private async close(projectId: Types.ObjectId): Promise<ProjectSummary | null> {
    const closed = await Project.collection.findOneAndUpdate(
      { _id: projectId, status: 'OPEN', $expr: { $lte: ['$deadline', '$$NOW'] } },
      [
        {
          $set: {
            status: 'CLOSED',
            closedAt: '$$NOW',
            updatedAt: '$$NOW',
            best: { $first: { $sortArray: { input: '$bids', sortBy: WINNER_ORDER } } },
          },
        },
        {
          $set: {
            winner: {
              $cond: [
                { $ifNull: ['$best', false] },
                { bidId: '$best._id', freelancerId: '$best.freelancerId', amountCents: '$best.amountCents' },
                null,
              ],
            },
          },
        },
        { $unset: 'best' },
      ],
      { returnDocument: 'after', projection: SUMMARY_PROJECTION },
    );
    if (!closed) {
      return null;
    }
    const summary = toSummary(closed as unknown as ProjectDoc);
    this.events.auctionClosed({ ...summary, acceptedAt: Date.now() });
    return summary;
  }
}
