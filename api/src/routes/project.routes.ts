import { Router } from 'express';
import { optionalAuth, requireAuth } from '../middleware/auth';
import { parse } from '../middleware/validate';
import { browseQuerySchema, createProjectSchema, idParamsSchema } from '../schemas';
import { AuthService } from '../services/auth.service';
import { ProjectService } from '../services/project.service';

export function projectRoutes(auth: AuthService, projects: ProjectService): Router {
  const router = Router();

  router.get('/', async (req, res) => {
    res.json(await projects.browse(parse(browseQuerySchema, req.query)));
  });

  router.post('/', requireAuth(auth, 'SELLER'), async (req, res) => {
    res.status(201).json(await projects.create(req.user!.id, parse(createProjectSchema, req.body)));
  });

  router.get('/:id', optionalAuth(auth), async (req, res) => {
    const { id } = parse(idParamsSchema, req.params);
    res.json(await projects.get(id, req.user?.role === 'FREELANCER' ? req.user.id : null));
  });

  router.get('/:id/bids', requireAuth(auth, 'SELLER'), async (req, res) => {
    const { id } = parse(idParamsSchema, req.params);
    res.json(await projects.listBids(id, req.user!.id));
  });

  return router;
}
