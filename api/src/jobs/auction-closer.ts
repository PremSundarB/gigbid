import { AuctionService } from '../services/auction.service';
import { logger } from '../logger';

/**
 * Polls for due auctions every intervalMs. Bids are rejected at the exact deadline by the bid filter, so this
 * job only affects how quickly the winner is announced, never whether a late bid gets in.
 * Returns a function that stops the timer.
 */
export function startAuctionCloser(auctions: AuctionService, intervalMs: number): () => void {
  let running = false;
  const timer = setInterval(async () => {
    if (running) {
      return;
    }
    running = true;
    try {
      const closed = await auctions.closeDueProjects();
      if (closed.length > 0) {
        logger.info('auctions closed', { count: closed.length });
      }
    } catch (error) {
      logger.error('auction closer failed', { error: (error as Error).message });
    } finally {
      running = false;
    }
  }, intervalMs);
  return () => clearInterval(timer);
}
