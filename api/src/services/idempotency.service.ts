import { createHash } from 'node:crypto';
import { Types, mongo } from 'mongoose';
import { AppError } from '../errors';
import { IdempotencyKey } from '../models/idempotency-key.model';

export interface StoredResponse {
  statusCode: number;
  body: unknown;
  replayed: boolean;
}

export function requestHash(method: string, path: string, body: unknown): string {
  return createHash('sha256').update(`${method} ${path} ${JSON.stringify(body)}`).digest('hex');
}

const isDuplicateKey = (error: unknown) => error instanceof mongo.MongoServerError && error.code === 11000;

/**
 * Runs an operation at most once per (user, Idempotency-Key):
 *   - first request: reserve the key (unique insert), run, store the response;
 *   - retry after completion: return the stored response unchanged;
 *   - retry while the first is still running: 409, try again shortly;
 *   - same key with a different body: 422, it is a client bug.
 * Client errors (4xx) are stored like successes so a retry sees the same answer. Server errors release the
 * key so the client can retry.
 */
export class IdempotencyService {
  async execute(userId: string, key: string, hash: string,
    operation: () => Promise<{ statusCode: number; body: unknown }>): Promise<StoredResponse> {
    const owner = new Types.ObjectId(userId);
    try {
      await IdempotencyKey.create({ userId: owner, key, requestHash: hash, state: 'IN_PROGRESS' });
    } catch (error) {
      if (!isDuplicateKey(error)) {
        throw error;
      }
      return this.replay(owner, key, hash);
    }

    let result: { statusCode: number; body: unknown };
    try {
      result = await operation();
    } catch (error) {
      if (!(error instanceof AppError) || error.status >= 500) {
        await IdempotencyKey.deleteOne({ userId: owner, key });
        throw error;
      }
      result = { statusCode: error.status, body: { error: { code: error.code, message: error.message } } };
    }
    await IdempotencyKey.updateOne({ userId: owner, key },
      { state: 'COMPLETED', statusCode: result.statusCode, body: result.body });
    return { ...result, replayed: false };
  }

  private async replay(userId: Types.ObjectId, key: string, hash: string): Promise<StoredResponse> {
    const existing = await IdempotencyKey.findOne({ userId, key }).lean();
    if (!existing) {
      throw new AppError(409, 'IDEMPOTENCY_RETRY', 'Request with this key is being retried; try again');
    }
    if (existing.requestHash !== hash) {
      throw new AppError(422, 'IDEMPOTENCY_KEY_REUSED', 'This Idempotency-Key was used with a different request');
    }
    if (existing.state !== 'COMPLETED') {
      throw new AppError(409, 'REQUEST_IN_PROGRESS', 'A request with this Idempotency-Key is still in progress');
    }
    return { statusCode: existing.statusCode!, body: existing.body, replayed: true };
  }
}
