// Real-time fan-out: M Socket.IO clients watch one project; bids are placed one at a time, and every client
// records (time received - time the API accepted the bid). All clients run in this one process, so the numbers
// include this process's own event-loop queueing and are an upper bound on what a single viewer would see.
import { io } from 'socket.io-client';
import { API, createProject, inBatches, percentiles, placeBid, registerUsers, sleep, writeResult } from './lib.mjs';

const CLIENT_COUNTS = (process.env.CLIENTS ?? '100,500,1000').split(',').map(Number);
const BIDS = Number(process.env.BIDS ?? 30);
const GAP_MS = 200;

const [seller] = await registerUsers('SELLER', 1);
const bidders = await registerUsers('FREELANCER', BIDS);

const rounds = [];
for (const clients of CLIENT_COUNTS) {
  const projectId = await createProject(seller, Date.now() + 3_600_000);
  const fromAccept = [];
  const fromEmit = [];
  const sockets = await inBatches(Array.from({ length: clients }), 100, () => new Promise((resolve, reject) => {
    const socket = io(API, { transports: ['websocket'], forceNew: true });
    socket.on('project:update', (update) => {
      const now = Date.now();
      fromAccept.push(now - update.acceptedAt);
      fromEmit.push(now - update.emittedAt);
    });
    socket.once('connect', () => {
      socket.emit('project:watch', projectId);
      resolve(socket);
    });
    socket.once('connect_error', reject);
  }));
  await sleep(1_000); // let every join reach the server

  for (let i = 0; i < BIDS; i++) {
    const res = await placeBid(bidders[i], projectId, 900_000 - i * 1_000);
    if (res.status !== 201) throw new Error(`bid failed: ${res.raw}`);
    await sleep(GAP_MS);
  }
  await sleep(2_000);
  sockets.forEach((socket) => socket.disconnect());

  rounds.push({
    clients,
    bids: BIDS,
    expectedDeliveries: clients * BIDS,
    delivered: fromAccept.length,
    acceptedToReceivedMs: percentiles(fromAccept),
    emittedToReceivedMs: percentiles(fromEmit),
  });
  console.error(JSON.stringify(rounds.at(-1)));
}

writeResult('fanout', { gapBetweenBidsMs: GAP_MS, rounds });
