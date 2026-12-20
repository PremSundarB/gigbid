import { ErrorRequestHandler, RequestHandler } from 'express';
import { AppError } from '../errors';
import { logger } from '../logger';

/** Every error response has the same shape: { "error": { "code", "message", "details"? } }. */
export const errorHandler: ErrorRequestHandler = (err, req, res, _next) => {
  if (err instanceof AppError) {
    res.status(err.status).json({ error: { code: err.code, message: err.message, details: err.details } });
    return;
  }
  if (err?.type === 'entity.parse.failed') {
    res.status(400).json({ error: { code: 'MALFORMED_JSON', message: 'Request body is not valid JSON' } });
    return;
  }
  logger.error('unhandled error', { method: req.method, path: req.path, error: (err as Error).message });
  res.status(500).json({ error: { code: 'INTERNAL', message: 'Unexpected error' } });
};

export const notFoundHandler: RequestHandler = (req, res) => {
  res.status(404).json({ error: { code: 'NOT_FOUND', message: `No route for ${req.method} ${req.path}` } });
};
