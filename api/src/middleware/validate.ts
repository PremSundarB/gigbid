import { z } from 'zod';
import { AppError } from '../errors';

/** Parses input with a zod schema; on failure throws a 400 listing every invalid field. */
export function parse<S extends z.ZodType>(schema: S, input: unknown): z.infer<S> {
  const result = schema.safeParse(input);
  if (!result.success) {
    throw new AppError(400, 'VALIDATION_FAILED', 'Validation failed', result.error.issues.map((issue) => ({
      path: issue.path.join('.'),
      message: issue.message,
    })));
  }
  return result.data;
}
