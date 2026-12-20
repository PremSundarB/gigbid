import { Router } from 'express';
import { parse } from '../middleware/validate';
import { loginSchema, registerSchema } from '../schemas';
import { AuthService } from '../services/auth.service';

export function authRoutes(auth: AuthService): Router {
  const router = Router();

  router.post('/register', async (req, res) => {
    res.status(201).json(await auth.register(parse(registerSchema, req.body)));
  });

  router.post('/login', async (req, res) => {
    res.json(await auth.login(parse(loginSchema, req.body)));
  });

  return router;
}
