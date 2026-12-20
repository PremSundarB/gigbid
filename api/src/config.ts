import { z } from 'zod';

const schema = z.object({
  PORT: z.coerce.number().int().min(0).max(65535).default(4000),
  MONGO_URL: z.string().min(1).default('mongodb://localhost:27017/gigbid'),
  JWT_SECRET: z.string().min(32, 'JWT_SECRET must be at least 32 characters'),
  JWT_TTL_SECONDS: z.coerce.number().int().positive().default(8 * 60 * 60),
  BCRYPT_ROUNDS: z.coerce.number().int().min(4).max(15).default(10),
  BID_RATE_LIMIT_PER_MINUTE: z.coerce.number().int().positive().default(30),
  CLOSER_INTERVAL_MS: z.coerce.number().int().positive().default(1000),
});

export type Config = z.infer<typeof schema>;

/** Fails fast at startup if the environment is incomplete, instead of failing on the first request. */
export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  return schema.parse(env);
}
