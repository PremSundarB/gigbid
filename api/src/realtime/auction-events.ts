import { ProjectSummary } from '../services/project-view';

export interface ProjectUpdate extends ProjectSummary {
  /** Server time (ms since epoch) when the bid was accepted or the auction closed. */
  acceptedAt: number;
}

/**
 * Port for pushing auction changes to viewers. The Socket.IO adapter implements it in production;
 * tests use a recording fake, so services never depend on Socket.IO directly.
 */
export interface AuctionEvents {
  bidAccepted(update: ProjectUpdate): void;
  auctionClosed(update: ProjectUpdate): void;
}
