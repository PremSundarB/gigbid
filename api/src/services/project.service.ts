import { Types } from 'mongoose';
import { AppError, forbidden, notFound } from '../errors';
import { BidDoc, Project, ProjectDoc } from '../models/project.model';
import { BrowseQuery, CreateProjectInput } from '../schemas';
import { BidView, toBidView } from './bid.service';
import { ProjectSummary, toSummary } from './project-view';

export interface ProjectView extends ProjectSummary {
  title: string;
  requirements: string;
  budgetMinCents: number;
  budgetMaxCents: number;
  sellerId: string;
  createdAt: string;
  biddingOpen: boolean;
  myBid: BidView | null;
}

export interface Page<T> {
  items: T[];
  page: number;
  limit: number;
  total: number;
}

export const SORT_SPECS = {
  deadline: { deadline: 1, _id: 1 },
  newest: { createdAt: -1, _id: -1 },
  budget: { budgetMaxCents: -1, _id: 1 },
} as const;

/** Inclusion projection for views. Bids are never listed; a viewer's own bid is added with $elemMatch. */
export const VIEW_FIELDS = {
  sellerId: 1, title: 1, requirements: 1, budgetMinCents: 1, budgetMaxCents: 1, deadline: 1, status: 1,
  bidCount: 1, lowestBidCents: 1, winner: 1, createdAt: 1,
} as const;

/** Open projects that still accept bids, optionally overlapping a budget range. Shared with the index benchmark. */
export function browseFilter(query: Pick<BrowseQuery, 'minBudgetCents' | 'maxBudgetCents'>, now: Date) {
  const filter: Record<string, unknown> = { status: 'OPEN', deadline: { $gt: now } };
  if (query.minBudgetCents !== undefined) {
    filter.budgetMaxCents = { $gte: query.minBudgetCents };
  }
  if (query.maxBudgetCents !== undefined) {
    filter.budgetMinCents = { $lte: query.maxBudgetCents };
  }
  return filter;
}

export class ProjectService {
  async create(sellerId: string, input: CreateProjectInput, now = new Date()): Promise<ProjectView> {
    if (input.deadline.getTime() <= now.getTime()) {
      throw new AppError(400, 'VALIDATION_FAILED', 'Validation failed', [
        { path: 'deadline', message: 'must be in the future' },
      ]);
    }
    const project = await Project.create({ ...input, sellerId: new Types.ObjectId(sellerId) });
    return toView(project.toObject(), null, now);
  }

  /** Open projects that still accept bids, with optional budget-overlap filter, sort and pagination. */
  async browse(query: BrowseQuery, now = new Date()): Promise<Page<ProjectView>> {
    const filter = browseFilter(query, now);
    const [items, total] = await Promise.all([
      Project.find(filter)
        .select(VIEW_FIELDS)
        .sort(SORT_SPECS[query.sort])
        .skip((query.page - 1) * query.limit)
        .limit(query.limit)
        .lean<ProjectDoc[]>(),
      Project.countDocuments(filter),
    ]);
    return { items: items.map((p) => toView(p, null, now)), page: query.page, limit: query.limit, total };
  }

  /** Anyone can view a project; a signed-in freelancer also sees their own bid. Other bids stay hidden. */
  async get(projectId: string, viewerId: string | null, now = new Date()): Promise<ProjectView> {
    const projection: Record<string, object | number> = viewerId
      ? { ...VIEW_FIELDS, bids: { $elemMatch: { freelancerId: new Types.ObjectId(viewerId) } } }
      : VIEW_FIELDS;
    const project = await Project.findById(projectId).select(projection).lean<ProjectDoc>();
    if (!project) {
      throw notFound('Project');
    }
    const myBid = viewerId && project.bids?.length ? toBidView(project._id, project.bids[0] as BidDoc) : null;
    return toView(project, myBid, now);
  }

  /** Full bid list, visible only to the seller who owns the project. */
  async listBids(projectId: string, sellerId: string): Promise<BidView[]> {
    const project = await Project.findById(projectId).select({ sellerId: 1, bids: 1 }).lean<ProjectDoc>();
    if (!project) {
      throw notFound('Project');
    }
    if (project.sellerId.toString() !== sellerId) {
      throw forbidden('Only the project owner can see all bids');
    }
    return project.bids
      .map((bid) => toBidView(project._id, bid as BidDoc))
      .sort((a, b) => a.amountCents - b.amountCents || a.amountSetAt.localeCompare(b.amountSetAt));
  }
}

function toView(project: ProjectDoc, myBid: BidView | null, now: Date): ProjectView {
  return {
    ...toSummary(project),
    title: project.title,
    requirements: project.requirements,
    budgetMinCents: project.budgetMinCents,
    budgetMaxCents: project.budgetMaxCents,
    sellerId: project.sellerId.toString(),
    createdAt: project.createdAt.toISOString(),
    biddingOpen: project.status === 'OPEN' && project.deadline.getTime() > now.getTime(),
    myBid,
  };
}
