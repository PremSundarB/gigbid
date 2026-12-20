import { Schema, model } from 'mongoose';

const IDEMPOTENCY_TTL_SECONDS = 24 * 60 * 60;

/**
 * One row per (user, Idempotency-Key). The unique index is what makes concurrent duplicates safe:
 * only one insert can win, every other attempt sees the existing row.
 */
const idempotencyKeySchema = new Schema({
  userId: { type: Schema.Types.ObjectId, required: true },
  key: { type: String, required: true },
  requestHash: { type: String, required: true },
  state: { type: String, enum: ['IN_PROGRESS', 'COMPLETED'], required: true },
  statusCode: { type: Number },
  body: { type: Schema.Types.Mixed },
  createdAt: { type: Date, default: Date.now, expires: IDEMPOTENCY_TTL_SECONDS },
});

idempotencyKeySchema.index({ userId: 1, key: 1 }, { unique: true });

export const IdempotencyKey = model('IdempotencyKey', idempotencyKeySchema);
