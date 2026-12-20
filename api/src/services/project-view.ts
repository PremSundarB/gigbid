import { Types } from 'mongoose';
import { ProjectDoc } from '../models/project.model';

/** The public summary pushed over Socket.IO and returned by the API. Never includes other bidders' details. */
export interface ProjectSummary {
  projectId: string;
  status: 'OPEN' | 'CLOSED';
  deadline: string;
  bidCount: number;
  lowestBidCents: number | null;
  winner: { bidId: string; freelancerId: string; amountCents: number } | null;
}

export type SummaryFields = Pick<ProjectDoc, 'status' | 'deadline' | 'bidCount' | 'lowestBidCents' | 'winner'> & {
  _id: Types.ObjectId;
};

/** Fields to fetch when only the summary is needed (bids stay in the database). */
export const SUMMARY_PROJECTION = { status: 1, deadline: 1, bidCount: 1, lowestBidCents: 1, winner: 1 } as const;

export function toSummary(project: SummaryFields): ProjectSummary {
  return {
    projectId: project._id.toString(),
    status: project.status,
    deadline: project.deadline.toISOString(),
    bidCount: project.bidCount,
    lowestBidCents: project.lowestBidCents ?? null,
    winner: project.winner
      ? {
          bidId: project.winner.bidId.toString(),
          freelancerId: project.winner.freelancerId.toString(),
          amountCents: project.winner.amountCents,
        }
      : null,
  };
}
