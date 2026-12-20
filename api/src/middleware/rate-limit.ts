import { RequestHandler } from 'express';
import { rateLimit } from 'express-rate-limit';

/**
 * Per-user fixed window on bid writes (runs after requireAuth, so the key is the user id, not the IP,
 * which would be shared behind NAT). The in-memory store is per process; with several API instances
 * a shared store such as Redis keeps one budget per user.
 */
export function bidRateLimit(perMinute: number): RequestHandler {
  return rateLimit({
    windowMs: 60_000,
    limit: perMinute,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    keyGenerator: (req) => req.user!.id,
    handler: (_req, res) => {
      res.status(429).json({ error: { code: 'RATE_LIMITED', message: `At most ${perMinute} bid requests per minute` } });
    },
  });
}
