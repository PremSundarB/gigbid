// Deadline correctness under concurrency. Each run fires a burst of new bids (POST) and bid updates (PATCH),
// spread evenly over a window that straddles the deadline, against several projects at once.
// A late bid is wrongly accepted if it was accepted although (a) the database wrote it at or after the deadline,
// or (b) the client only sent it at or after the deadline. Both must be 0.
import { MongoClient, ObjectId } from 'mongodb';
import { createProject, inBatches, MONGO_URL, placeBid, registerUsers, sleep, updateBid, writeResult } from './lib.mjs';

const RUNS = Number(process.env.RUNS ?? 5);
const PROJECTS = Number(process.env.PROJECTS ?? 20);
const FREELANCERS = 150; // half place a bid early and update it in the burst; half place a new bid in the burst
const WINDOW_MS = Number(process.env.WINDOW_MS ?? 800);
const SETUP_MS = 10_000;

const amount = () => 1_000 + Math.floor(Math.random() * 900_000);
const shuffle = (items) => items.map((v) => [Math.random(), v]).sort((a, b) => a[0] - b[0]).map(([, v]) => v);

const [seller] = await registerUsers('SELLER', 1);
const freelancers = await registerUsers('FREELANCER', FREELANCERS);
const updaters = freelancers.slice(0, FREELANCERS / 2);
const newcomers = freelancers.slice(FREELANCERS / 2);
const mongo = await MongoClient.connect(MONGO_URL);
const projectsCollection = mongo.db().collection('projects');

const runs = [];
for (let run = 1; run <= RUNS; run++) {
  const deadline = Date.now() + SETUP_MS;
  const projectIds = await inBatches(Array.from({ length: PROJECTS }), 20, () => createProject(seller, deadline));

  const earlyBids = await inBatches(projectIds.flatMap((p) => updaters.map((f) => ({ p, f }))), 100, async ({ p, f }) => {
    const res = await placeBid(f, p, amount());
    if (res.status !== 201) throw new Error(`early bid failed: ${res.raw}`);
    return { f, bidId: res.body.bid.id };
  });
  const windowStart = deadline - WINDOW_MS / 2;
  if (Date.now() > windowStart - 500) throw new Error('setup overran the burst window; raise SETUP_MS');

  const requests = shuffle([
    ...projectIds.flatMap((p) => newcomers.map((f) => ({ kind: 'POST', send: () => placeBid(f, p, amount()) }))),
    ...earlyBids.map(({ f, bidId }) => ({ kind: 'PATCH', send: () => updateBid(f, bidId, amount()) })),
  ]).map((request, i, all) => ({ ...request, at: windowStart + (i * WINDOW_MS) / all.length }));

  const outcomes = await Promise.all(requests.map(async (request) => {
    await sleep(request.at - Date.now());
    const sentAt = Date.now();
    const res = await request.send();
    const bid = res.body?.bid;
    return {
      kind: request.kind,
      sentAt,
      status: res.status,
      code: res.body?.error?.code ?? null,
      writtenAt: bid ? Date.parse(request.kind === 'POST' ? bid.placedAt : bid.updatedAt) : null,
    };
  }));

  await sleep(Math.max(0, deadline + 2_500 - Date.now())); // let the closer finish
  const accepted = outcomes.filter((o) => o.status === 200 || o.status === 201);
  const rejectedClosed = outcomes.filter((o) => o.code === 'BIDDING_CLOSED');
  const other = outcomes.filter((o) => !accepted.includes(o) && !rejectedClosed.includes(o));

  // Independent check in the database: no stored bid may have been written at or after its project's deadline.
  const [stored] = await projectsCollection.aggregate([
    { $match: { _id: { $in: projectIds.map((id) => new ObjectId(id)) } } },
    { $unwind: '$bids' },
    {
      $group: {
        _id: null,
        bids: { $sum: 1 },
        writtenLate: { $sum: { $cond: [{ $gte: ['$bids.updatedAt', '$deadline'] }, 1, 0] } },
      },
    },
  ]).toArray();
  const closed = await projectsCollection.countDocuments({
    _id: { $in: projectIds.map((id) => new ObjectId(id)) }, status: 'CLOSED',
  });

  runs.push({
    run,
    attempted: outcomes.length,
    sentBeforeDeadline: outcomes.filter((o) => o.sentAt < deadline).length,
    sentAtOrAfterDeadline: outcomes.filter((o) => o.sentAt >= deadline).length,
    acceptedBeforeDeadline: accepted.filter((o) => o.writtenAt < deadline).length,
    rejectedAfterDeadline: rejectedClosed.length,
    rejectedInFlight: rejectedClosed.filter((o) => o.sentAt < deadline).length,
    lateWronglyAcceptedByWriteTime: accepted.filter((o) => o.writtenAt >= deadline).length,
    lateWronglyAcceptedBySendTime: accepted.filter((o) => o.sentAt >= deadline).length,
    otherResponses: other.length,
    otherCodes: [...new Set(other.map((o) => `${o.status} ${o.code}`))],
    storedBids: stored.bids,
    storedBidsWrittenLate: stored.writtenLate,
    projectsClosed: `${closed}/${projectIds.length}`,
  });
  console.error(JSON.stringify(runs.at(-1)));
}
await mongo.close();

const total = (field) => runs.reduce((sum, r) => sum + r[field], 0);
writeResult('deadline-race', {
  setup: { runs: RUNS, projectsPerRun: PROJECTS, freelancers: FREELANCERS, windowMs: WINDOW_MS },
  totals: {
    attempted: total('attempted'),
    acceptedBeforeDeadline: total('acceptedBeforeDeadline'),
    rejectedAfterDeadline: total('rejectedAfterDeadline'),
    lateWronglyAccepted: total('lateWronglyAcceptedByWriteTime') + total('lateWronglyAcceptedBySendTime'),
    storedBidsWrittenLate: total('storedBidsWrittenLate'),
    otherResponses: total('otherResponses'),
  },
  runs,
});
