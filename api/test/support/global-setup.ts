import { MongoMemoryServer } from 'mongodb-memory-server';

// Same major version as production (docker-compose uses mongo:7).
export const MONGO_VERSION = '7.0.14';

export default async function globalSetup() {
  const server = await MongoMemoryServer.create({ binary: { version: MONGO_VERSION } });
  (globalThis as { __MONGO__?: MongoMemoryServer }).__MONGO__ = server;
  process.env.MONGO_TEST_URI = server.getUri();
}
