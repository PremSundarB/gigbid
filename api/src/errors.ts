/**
 * An error the client caused or can act on. The error handler turns it into the standard JSON shape;
 * anything that is not an AppError becomes a generic 500 so internals never leak.
 */
export class AppError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly details?: unknown,
  ) {
    super(message);
  }
}

export const notFound = (what: string) => new AppError(404, 'NOT_FOUND', `${what} not found`);
export const forbidden = (message: string) => new AppError(403, 'FORBIDDEN', message);
