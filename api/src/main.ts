import { loadConfig } from './config';
import { logger } from './logger';
import { startServer } from './server';

async function main() {
  const config = loadConfig();
  const server = await startServer(config);
  logger.info('GigBid API listening', { port: config.PORT });

  const shutdown = async (signal: string) => {
    logger.info('shutting down', { signal });
    await server.stop();
    process.exit(0);
  };
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
  process.on('SIGINT', () => void shutdown('SIGINT'));
}

main().catch((error) => {
  logger.error('failed to start', { error: (error as Error).message });
  process.exit(1);
});
