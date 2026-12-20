import express, { Express } from 'express';
import swaggerUi from 'swagger-ui-express';
import { Config } from './config';
import { errorHandler, notFoundHandler } from './middleware/error-handler';
import { openApiDocument } from './openapi';
import { AuctionEvents } from './realtime/auction-events';
import { authRoutes } from './routes/auth.routes';
import { bidRoutes } from './routes/bid.routes';
import { projectRoutes } from './routes/project.routes';
import { AuthService } from './services/auth.service';
import { BidService } from './services/bid.service';
import { IdempotencyService } from './services/idempotency.service';
import { ProjectService } from './services/project.service';

/**
 * Builds the Express app with its dependencies passed in (composition root). Tests call this with a fake
 * AuctionEvents and an in-memory MongoDB; main.ts calls it with Socket.IO and the real database.
 */
export function createApp(config: Config, events: AuctionEvents): Express {
  const auth = new AuthService(config);
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1);
  app.use(express.json({ limit: '100kb' }));

  app.get('/api/health', (_req, res) => {
    res.json({ status: 'ok' });
  });
  app.get('/api/openapi.json', (_req, res) => {
    res.json(openApiDocument);
  });
  app.use('/api/docs', swaggerUi.serve, swaggerUi.setup(openApiDocument));

  app.use('/api/auth', authRoutes(auth));
  app.use('/api/projects', projectRoutes(auth, new ProjectService()));
  app.use('/api/bids', bidRoutes(auth, new BidService(events), new IdempotencyService(),
    config.BID_RATE_LIMIT_PER_MINUTE));

  app.use(notFoundHandler);
  app.use(errorHandler);
  return app;
}
