// Winner correctness: N auctions with deliberate ties and bid updates, run concurrently. Each auction's bids are
// sent one after another, so the client knows the true order. The expected winner is the lowest amount; ties go
// to whoever set that amount first (an update that keeps the same amount keeps its place).
import { createProject, inBatches, placeBid, registerUsers, sleep, updateBid, writeResult, call } from './lib.mjs';

const AUCTIONS = Number(process.env.AUCTIONS ?? 300);
const EMPTY_AUCTIONS = 10;
const POOL = 8;
const AMOUNTS = [50_000, 55_000, 60_000]; // few distinct amounts, so most auctions contain ties
const DEADLINE_MS = 15_000;

const pick = (items) => items[Math.floor(Math.random() * items.length)];
const [seller] = await registerUsers('SELLER', 1);
const pool = await registerUsers('FREELANCER', POOL);
const deadline = Date.now() + DEADLINE_MS;

async function runAuction(index) {
  const projectId = await createProject(seller, deadline);
  if (index < EMPTY_AUCTIONS) return { projectId, expected: null, ties: false, steps: 0 };
  const bidders = [...pool].sort(() => Math.random() - 0.5).slice(0, 3 + Math.floor(Math.random() * (POOL - 2)));
  const bids = new Map();
  let order = 0;
  let steps = 0;
  for (const f of bidders) {
    const amountCents = pick(AMOUNTS);
    const res = await placeBid(f, projectId, amountCents);
    if (res.status !== 201) throw new Error(`bid failed: ${res.raw}`);
    bids.set(f.id, { bidId: res.body.bid.id, amountCents, setOrder: order++ });
    steps++;
    await sleep(3); // keeps database timestamps of consecutive writes distinct
  }
  for (const f of bidders.filter(() => Math.random() < 0.4)) {
    const bid = bids.get(f.id);
    const amountCents = Math.random() < 0.3 ? bid.amountCents : pick(AMOUNTS);
    const res = await updateBid(f, bid.bidId, amountCents);
    if (res.status !== 200) throw new Error(`update failed: ${res.raw}`);
    if (amountCents !== bid.amountCents) bids.set(f.id, { ...bid, amountCents, setOrder: order++ });
    steps++;
    await sleep(3);
  }
  const ranked = [...bids.values()].sort((a, b) => a.amountCents - b.amountCents || a.setOrder - b.setOrder);
  return { projectId, expected: ranked[0], ties: ranked.length > 1 && ranked[1].amountCents === ranked[0].amountCents, steps };
}

const auctions = await inBatches(Array.from({ length: AUCTIONS }), 50, (_, i) => runAuction(i));
if (Date.now() >= deadline) throw new Error('bidding overran the deadline; raise DEADLINE_MS');
await sleep(deadline + 3_000 - Date.now());

const checked = await inBatches(auctions, 50, async (auction) => {
  const project = (await call('GET', `/projects/${auction.projectId}`)).body;
  const correct = project.status === 'CLOSED' && (auction.expected === null
    ? project.winner === null
    : project.winner?.bidId === auction.expected.bidId && project.winner.amountCents === auction.expected.amountCents);
  return { ...auction, closed: project.status === 'CLOSED', correct };
});

const correct = checked.filter((a) => a.correct).length;
writeResult('winner-correctness', {
  auctions: AUCTIONS,
  withoutBids: EMPTY_AUCTIONS,
  withTiesForLowest: checked.filter((a) => a.ties).length,
  bidRequests: checked.reduce((sum, a) => sum + a.steps, 0),
  closed: checked.filter((a) => a.closed).length,
  correct,
  correctPct: Number(((100 * correct) / AUCTIONS).toFixed(2)),
  wrong: checked.filter((a) => !a.correct).map((a) => a.projectId),
});
