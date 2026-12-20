/**
 * Browse/filter query time before vs after the Project model's indexes, using explain("executionStats").
 * Seeds a throwaway database, measures with only the _id index, runs Project.syncIndexes() (the indexes the
 * app really declares), and measures again. The queries come from ProjectService, so they are the ones the API runs.
 *
 * Usage: MONGO_URL=mongodb://localhost:27018/gigbid_bench npx tsx bench/index-benchmark.ts [out.json]
 */
import { writeFileSync } from 'node:fs';
import { performance } from 'node:perf_hooks';
import mongoose, { Types } from 'mongoose';
import { Project } from '../src/models/project.model';
import { browseFilter, SORT_SPECS, VIEW_FIELDS } from '../src/services/project.service';

const TOTAL = Number(process.env.PROJECTS ?? 500_000);
const OPEN_SHARE = 0.1;
const BATCH = 10_000;
const TIMED_RUNS = 15;
const DAY = 86_400_000;

const now = new Date();
let seed = 20261219;
const random = () => {
  seed = (seed * 1_103_515_245 + 12_345) % 2 ** 31;
  return seed / 2 ** 31;
};

function makeProject(i: number) {
  const open = random() < OPEN_SHARE;
  const createdAt = new Date(now.getTime() - random() * 365 * DAY);
  const budgetMinCents = Math.round(5_000 + random() * 495_000);
  return {
    sellerId: new Types.ObjectId(),
    title: `Project ${i}`,
    requirements: 'Seeded by the index benchmark.',
    budgetMinCents,
    budgetMaxCents: budgetMinCents + Math.round(random() * 500_000),
    deadline: open ? new Date(now.getTime() + random() * 60 * DAY) : new Date(createdAt.getTime() + random() * 14 * DAY),
    status: open ? 'OPEN' : 'CLOSED',
    bids: [],
    bidCount: 0,
    lowestBidCents: null,
    winner: null,
    createdAt,
    updatedAt: createdAt,
  };
}

const QUERIES = [
  { name: 'browse by deadline', filter: browseFilter({}, now), sort: SORT_SPECS.deadline },
  {
    name: 'budget filter + deadline',
    filter: browseFilter({ minBudgetCents: 200_000, maxBudgetCents: 300_000 }, now),
    sort: SORT_SPECS.deadline,
  },
  { name: 'browse newest', filter: browseFilter({}, now), sort: SORT_SPECS.newest },
  { name: 'browse highest budget', filter: browseFilter({}, now), sort: SORT_SPECS.budget },
];

const median = (values: number[]) => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)];

function planStages(plan: Record<string, any>): string[] {
  const children = [plan.inputStage, ...(plan.inputStages ?? [])].filter(Boolean);
  return [plan.stage, ...children.flatMap(planStages)];
}

async function measure() {
  const results = [];
  for (const query of QUERIES) {
    const find = () => Project.find(query.filter).select(VIEW_FIELDS).sort(query.sort).limit(20).lean();
    const explain = (await find().explain('executionStats')) as unknown as Record<string, any>;
    const stats = explain.executionStats;
    const findMs: number[] = [];
    const countMs: number[] = [];
    for (let i = 0; i < TIMED_RUNS; i++) {
      let start = performance.now();
      await find();
      findMs.push(performance.now() - start);
      start = performance.now();
      await Project.countDocuments(query.filter);
      countMs.push(performance.now() - start);
    }
    results.push({
      query: query.name,
      plan: planStages(explain.queryPlanner.winningPlan).join(' <- '),
      executionTimeMillis: stats.executionTimeMillis,
      totalDocsExamined: stats.totalDocsExamined,
      totalKeysExamined: stats.totalKeysExamined,
      medianFindMs: Number(median(findMs).toFixed(3)),
      medianCountMs: Number(median(countMs).toFixed(3)),
    });
  }
  return results;
}

async function main() {
  mongoose.set('autoIndex', false);
  await mongoose.connect(process.env.MONGO_URL ?? 'mongodb://localhost:27018/gigbid_bench');
  await mongoose.connection.dropDatabase();
  for (let start = 0; start < TOTAL; start += BATCH) {
    const docs = Array.from({ length: Math.min(BATCH, TOTAL - start) }, (_, k) => makeProject(start + k));
    await Project.collection.insertMany(docs, { ordered: false });
  }
  const open = await Project.countDocuments(browseFilter({}, now));

  const before = await measure();
  await Project.syncIndexes();
  const after = await measure();

  const comparison = before.map((b, i) => {
    const a = after[i];
    const pct = (x: number, y: number) => (x === 0 ? null : Number((100 * (x - y) / x).toFixed(1)));
    return {
      query: b.query,
      before: b,
      after: a,
      findImprovementPct: pct(b.medianFindMs, a.medianFindMs),
      countImprovementPct: pct(b.medianCountMs, a.medianCountMs),
      docsExaminedReductionPct: pct(b.totalDocsExamined, a.totalDocsExamined),
    };
  });
  const result = { date: now.toISOString(), projects: TOTAL, openAndBiddable: open, timedRuns: TIMED_RUNS, comparison };
  const json = JSON.stringify(result, null, 2);
  if (process.argv[2]) writeFileSync(process.argv[2], json);
  console.log(json);
  await mongoose.connection.dropDatabase();
  await mongoose.disconnect();
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
