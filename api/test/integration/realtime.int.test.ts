import { AddressInfo } from 'node:net';
import { io as connect, Socket } from 'socket.io-client';
import { Express } from 'express';
import { createServer, Server as HttpServer } from 'node:http';
import { createApp } from '../../src/app';
import { createSocketServer } from '../../src/realtime/socket-server';
import { AuctionService } from '../../src/services/auction.service';
import { ProjectUpdate } from '../../src/realtime/auction-events';
import {
  connectTestDb, createProject, disconnectTestDb, placeBid, registerUser, sleep, testConfig,
} from '../support/test-app';

let httpServer: HttpServer;
let app: Express;
let auctions: AuctionService;
let url: string;
const sockets: Socket[] = [];
let closeIo: () => Promise<void>;

beforeAll(async () => {
  await connectTestDb();
  httpServer = createServer();
  const { io, events } = createSocketServer(httpServer);
  closeIo = () => io.close();
  app = createApp(testConfig(), events);
  auctions = new AuctionService(events);
  httpServer.on('request', app);
  await new Promise<void>((resolve) => httpServer.listen(0, resolve));
  url = `http://127.0.0.1:${(httpServer.address() as AddressInfo).port}`;
});

afterAll(async () => {
  sockets.forEach((socket) => socket.disconnect());
  await closeIo();
  await disconnectTestDb();
});

const watcher = async (projectId: string) => {
  const socket = connect(url, { transports: ['websocket'] });
  sockets.push(socket);
  await new Promise<void>((resolve) => socket.on('connect', () => resolve()));
  socket.emit('project:watch', projectId);
  await sleep(50);
  return socket;
};

const next = (socket: Socket, event: string) =>
  new Promise<ProjectUpdate & { emittedAt: number }>((resolve) => socket.once(event, resolve));

describe('real-time updates', () => {
  it('pushes the new lowest bid and count to every watcher of that project only', async () => {
    const seller = await registerUser(app, 'SELLER');
    const freelancer = await registerUser(app, 'FREELANCER');
    const projectId = await createProject(app, seller, 60_000);
    const otherProject = await createProject(app, seller, 60_000);
    const [w1, w2] = await Promise.all([watcher(projectId), watcher(projectId)]);
    const bystander = await watcher(otherProject);
    let bystanderGotUpdate = false;
    bystander.on('project:update', () => { bystanderGotUpdate = true; });

    const updates = Promise.all([next(w1, 'project:update'), next(w2, 'project:update')]);
    await placeBid(app, freelancer, projectId, 77_700);
    const [u1, u2] = await updates;

    expect(u1).toMatchObject({ projectId, bidCount: 1, lowestBidCents: 77_700, status: 'OPEN' });
    expect(u2.lowestBidCents).toBe(77_700);
    expect(u1.emittedAt).toBeGreaterThanOrEqual(u1.acceptedAt);
    await sleep(50);
    expect(bystanderGotUpdate).toBe(false);
  });

  it('announces the winner when the auction closes', async () => {
    const seller = await registerUser(app, 'SELLER');
    const freelancer = await registerUser(app, 'FREELANCER');
    const projectId = await createProject(app, seller, 500);
    const socket = await watcher(projectId);
    const bid = (await placeBid(app, freelancer, projectId, 55_500)).body.bid;
    await sleep(550);

    const closed = next(socket, 'project:closed');
    await auctions.closeDueProjects();

    expect(await closed).toMatchObject({ projectId, status: 'CLOSED', winner: { bidId: bid.id, amountCents: 55_500 } });
  });

  it('ignores watch requests with invalid ids', async () => {
    const socket = await watcher('not-an-id');
    expect(socket.connected).toBe(true);
  });
});
