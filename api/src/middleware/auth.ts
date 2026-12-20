import { NextFunction, Request, RequestHandler, Response } from 'express';
import { AppError, forbidden } from '../errors';
import { Role } from '../models/user.model';
import { AuthService, AuthUser } from '../services/auth.service';

declare module 'express-serve-static-core' {
  interface Request {
    user?: AuthUser;
  }
}

const bearer = (req: Request) => {
  const header = req.headers.authorization;
  return header?.startsWith('Bearer ') ? header.slice('Bearer '.length) : null;
};

/** Requires a valid JWT and, if roles are given, one of those roles. */
export function requireAuth(auth: AuthService, ...roles: Role[]): RequestHandler {
  return (req: Request, _res: Response, next: NextFunction) => {
    const token = bearer(req);
    const user = token ? auth.verify(token) : null;
    if (!user) {
      throw new AppError(401, 'UNAUTHENTICATED', 'Authentication required');
    }
    if (roles.length > 0 && !roles.includes(user.role)) {
      throw forbidden(`Requires role ${roles.join(' or ')}`);
    }
    req.user = user;
    next();
  };
}

/** Attaches the user when a valid token is present, but lets anonymous requests through. */
export function optionalAuth(auth: AuthService): RequestHandler {
  return (req: Request, _res: Response, next: NextFunction) => {
    const token = bearer(req);
    req.user = (token && auth.verify(token)) || undefined;
    next();
  };
}
