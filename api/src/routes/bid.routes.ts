import { Router } from 'express';
import { AppError } from '../errors';
import { requireAuth } from '../middleware/auth';
import { bidRateLimit } from '../middleware/rate-limit';
import { parse } from '../middleware/validate';
import { idParamsSchema, idempotencyKeySchema, placeBidSchema, updateBidSchema } from '../schemas';
import { AuthService } from '../services/auth.service';
import { BidService } from '../services/bid.service';
import { IdempotencyService, requestHash } from '../services/idempotency.service';

export function bidRoutes(auth: AuthService, bids: BidService, idempotency: IdempotencyService,
  ratePerMinute: number): Router {
  const router = Router();
  const freelancerOnly = requireAuth(auth, 'FREELANCER');
  const limited = bidRateLimit(ratePerMinute);

  router.post('/', freelancerOnly, limited, async (req, res) => {
    const key = req.header('Idempotency-Key');
    if (!idempotencyKeySchema.safeParse(key).success) {
      throw new AppError(400, 'IDEMPOTENCY_KEY_REQUIRED', 'Send an Idempotency-Key header (8-100 characters)');
    }
    const input = parse(placeBidSchema, req.body);
    const result = await idempotency.execute(req.user!.id, key!, requestHash('POST', '/api/bids', input),
      async () => ({ statusCode: 201, body: await bids.place(req.user!.id, input) }));
    if (result.replayed) {
      res.setHeader('Idempotent-Replayed', 'true');
    }
    res.status(result.statusCode).json(result.body);
  });

  router.patch('/:id', freelancerOnly, limited, async (req, res) => {
    const { id } = parse(idParamsSchema, req.params);
    res.json(await bids.update(req.user!.id, id, parse(updateBidSchema, req.body)));
  });

  router.get('/mine', freelancerOnly, async (req, res) => {
    res.json(await bids.listMine(req.user!.id));
  });

  return router;
}
