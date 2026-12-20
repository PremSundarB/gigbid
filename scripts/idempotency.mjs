// Idempotency keys on POST /bids. Every bid request is sent several times with the same key, both one after
// another (client retries) and all at once (a double-click or a retry racing the original).
import { randomUUID } from 'node:crypto';
import { MongoClient, ObjectId } from 'mongodb';
import { createProject, inBatches, MONGO_URL, placeBid, registerUsers, writeResult } from './lib.mjs';

const COPIES = Number(process.env.COPIES ?? 5);
const PAIRS_PER_MODE = 200;
const FREELANCERS = 20;

const [seller] = await registerUsers('SELLER', 1);
const freelancers = await registerUsers('FREELANCER', FREELANCERS);
const projectIds = await inBatches(Array.from({ length: (2 * PAIRS_PER_MODE) / FREELANCERS }), 10,
  () => createProject(seller, Date.now() + 3_600_000));
const pairs = projectIds.flatMap((projectId) => freelancers.map((f) => ({ f, projectId, key: randomUUID() })));
const sequentialPairs = pairs.slice(0, PAIRS_PER_MODE);
const concurrentPairs = pairs.slice(PAIRS_PER_MODE);

const sequential = await inBatches(sequentialPairs, 20, async ({ f, projectId, key }) => {
  const responses = [];
  for (let i = 0; i < COPIES; i++) responses.push(await placeBid(f, projectId, 42_000, key));
  return responses;
});
const concurrent = await inBatches(concurrentPairs, 20, ({ f, projectId, key }) =>
  Promise.all(Array.from({ length: COPIES }, () => placeBid(f, projectId, 42_000, key))));

const tally = (groups) => {
  const counts = {};
  for (const r of groups.flat()) {
    const label = r.replayed ? `${r.status} replay` : `${r.status} ${r.body?.error?.code ?? 'original'}`;
    counts[label] = (counts[label] ?? 0) + 1;
  }
  return counts;
};
const identicalReplays = (groups) => groups.reduce((sum, responses) => {
  const original = responses.find((r) => r.status === 201 && !r.replayed);
  return sum + responses.filter((r) => r.replayed && original && r.raw === original.raw && r.status === original.status).length;
}, 0);

// Count what was actually stored: one bid per (freelancer, project) pair is correct; more is a duplicate.
const mongo = await MongoClient.connect(MONGO_URL);
const stored = await mongo.db().collection('projects').aggregate([
  { $match: { _id: { $in: projectIds.map((id) => new ObjectId(id)) } } },
  { $unwind: '$bids' },
  { $group: { _id: { project: '$_id', freelancer: '$bids.freelancerId' }, bids: { $sum: 1 } } },
]).toArray();
await mongo.close();

// Two more cases: the same key with a different body, and a retry without the key after success.
const [probe] = sequentialPairs;
const reusedKey = await placeBid(probe.f, probe.projectId, 43_000, probe.key);
const newKey = await placeBid(probe.f, probe.projectId, 42_000);

writeResult('idempotency', {
  copiesPerRequest: COPIES,
  logicalRequests: pairs.length,
  httpRequests: pairs.length * COPIES,
  sequential: { responses: tally(sequential), replays: COPIES * PAIRS_PER_MODE - PAIRS_PER_MODE, identicalReplays: identicalReplays(sequential) },
  concurrent: { responses: tally(concurrent), identicalReplays: identicalReplays(concurrent) },
  storedPairs: stored.length,
  duplicatesCreated: stored.reduce((sum, s) => sum + s.bids - 1, 0),
  missingBids: pairs.length - stored.length,
  sameKeyDifferentBody: `${reusedKey.status} ${reusedKey.body?.error?.code}`,
  differentKeyAfterSuccess: `${newKey.status} ${newKey.body?.error?.code}`,
});
