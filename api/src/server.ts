import { createServer, Server as HttpServer } from 'node:http';
import mongoose from 'mongoose';
import { createApp } from './app';
import { Config } from './config';
import { startAuctionCloser } from './jobs/auction-closer';
import { createSocketServer } from './realtime/socket-server';
import { AuctionService } from './services/auction.service';

export interface RunningServer {
  httpServer: HttpServer;
  stop(): Promise<void>;
}

/** Wires HTTP, Socket.IO, MongoDB and the auction closer together and starts listening. */
export async function startServer(config: Config): Promise<RunningServer> {
  await mongoose.connect(config.MONGO_URL);
  const httpServer = createServer();
  const { io, events } = createSocketServer(httpServer);
  httpServer.on('request', createApp(config, events));
  const stopCloser = startAuctionCloser(new AuctionService(events), config.CLOSER_INTERVAL_MS);
  await new Promise<void>((resolve) => httpServer.listen(config.PORT, resolve));

  return {
    httpServer,
    async stop() {
      stopCloser();
      await io.close();
      await mongoose.disconnect();
    },
  };
}
