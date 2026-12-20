export type Role = 'SELLER' | 'FREELANCER';

export interface SessionUser {
  id: string;
  name: string;
  email: string;
  role: Role;
}

export interface Winner {
  bidId: string;
  freelancerId: string;
  amountCents: number;
}

export interface ProjectSummary {
  projectId: string;
  status: 'OPEN' | 'CLOSED';
  deadline: string;
  bidCount: number;
  lowestBidCents: number | null;
  winner: Winner | null;
}

export interface Bid {
  id: string;
  projectId: string;
  freelancerId: string;
  amountCents: number;
  message: string;
  placedAt: string;
  amountSetAt: string;
  updatedAt: string;
}

export interface Project extends ProjectSummary {
  title: string;
  requirements: string;
  budgetMinCents: number;
  budgetMaxCents: number;
  sellerId: string;
  createdAt: string;
  biddingOpen: boolean;
  myBid: Bid | null;
}

export interface Page<T> {
  items: T[];
  page: number;
  limit: number;
  total: number;
}
