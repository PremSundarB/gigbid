// k6 load test for POST /api/bids and GET /api/projects. Each scenario runs alone with a constant number of VUs.
// Bids: iteration i bids on project (i mod PROJECTS) as freelancer floor(i / PROJECTS), so every request is a
// new, valid (freelancer, project) pair and writes are spread across projects instead of one hot document.
import http from 'k6/http';
import exec from 'k6/execution';
import { check } from 'k6';

const BASE = __ENV.BASE_URL || 'http://localhost:4000';
const VUS = Number(__ENV.VUS || 50);
const DURATION = __ENV.DURATION || '30s';
const SECONDS = parseInt(DURATION, 10);
const PROJECTS = Number(__ENV.PROJECTS || 4000);
const FREELANCERS = 60;
const RUN = Date.now();

const SCENARIOS = ['place_bid', 'browse_projects'];
const scenario = (execName, index) => ({
  executor: 'constant-vus', exec: execName, vus: VUS, duration: DURATION, startTime: `${index * (SECONDS + 5)}s`,
});

export const options = {
  setupTimeout: '5m',
  scenarios: {
    place_bid: scenario('placeBid', 0),
    browse_projects: scenario('browseProjects', 1),
  },
  // Per-scenario thresholds make k6 report per-scenario metrics; they are loose on purpose.
  thresholds: {
    'http_req_duration{scenario:place_bid}': ['p(99)<5000'],
    'http_req_duration{scenario:browse_projects}': ['p(99)<5000'],
    'http_req_failed{scenario:place_bid}': ['rate<0.01'],
    'http_req_failed{scenario:browse_projects}': ['rate<0.01'],
    'http_reqs{scenario:place_bid}': ['count>0'],
    'http_reqs{scenario:browse_projects}': ['count>0'],
  },
  summaryTrendStats: ['avg', 'med', 'p(95)', 'p(99)', 'max'],
};

const JSON_HEADERS = { 'Content-Type': 'application/json' };
const auth = (token, extra = {}) => ({ headers: { ...JSON_HEADERS, Authorization: `Bearer ${token}`, ...extra } });

function register(role, count) {
  const tokens = [];
  for (let start = 0; start < count; start += 20) {
    const batch = [];
    for (let i = start; i < Math.min(count, start + 20); i++) {
      batch.push(['POST', `${BASE}/api/auth/register`, JSON.stringify({
        name: `${role} ${i}`, email: `load-${role.toLowerCase()}-${RUN}-${i}@example.com`, password: 'load-test-password', role,
      }), { headers: JSON_HEADERS }]);
    }
    http.batch(batch).forEach((res) => tokens.push(res.json().token));
  }
  return tokens;
}

export function setup() {
  const [seller] = register('SELLER', 1);
  const freelancers = register('FREELANCER', FREELANCERS);
  const deadline = new Date(Date.now() + 3 * 3600 * 1000).toISOString();
  const projects = [];
  for (let start = 0; start < PROJECTS; start += 100) {
    const batch = [];
    for (let i = start; i < Math.min(PROJECTS, start + 100); i++) {
      const min = 10_000 + (i % 50) * 5_000;
      batch.push(['POST', `${BASE}/api/projects`, JSON.stringify({
        title: `Load project ${i}`, requirements: 'Created by the k6 setup.',
        budgetMinCents: min, budgetMaxCents: min + 500_000, deadline,
      }), auth(seller)]);
    }
    http.batch(batch).forEach((res) => projects.push(res.json().projectId));
  }
  return { freelancers, projects };
}

export function placeBid(data) {
  const i = exec.scenario.iterationInTest;
  const freelancer = data.freelancers[Math.floor(i / PROJECTS) % FREELANCERS];
  const res = http.post(`${BASE}/api/bids`, JSON.stringify({
    projectId: data.projects[i % PROJECTS], amountCents: 9_000 + (i % 1_000),
  }), { ...auth(freelancer, { 'Idempotency-Key': `load-${RUN}-${i}` }), tags: { name: 'POST /api/bids' } });
  check(res, { 'bid 201': (r) => r.status === 201 });
}

const SORTS = ['deadline', 'newest', 'budget'];

export function browseProjects() {
  const sort = SORTS[Math.floor(Math.random() * SORTS.length)];
  const page = 1 + Math.floor(Math.random() * 5);
  const budget = Math.random() < 0.5 ? `&minBudgetCents=${50_000 + Math.floor(Math.random() * 100_000)}` : '';
  const res = http.get(`${BASE}/api/projects?sort=${sort}&page=${page}&limit=20${budget}`, {
    tags: { name: 'GET /api/projects' },
  });
  check(res, { 'browse 200': (r) => r.status === 200 });
}

export function handleSummary(data) {
  const out = { vus: VUS, durationSeconds: SECONDS, projects: PROJECTS, freelancers: FREELANCERS, scenarios: {} };
  // options.scenarios is a Go-backed object inside handleSummary, so iterate our own list of names.
  for (const name of SCENARIOS) {
    const latency = data.metrics[`http_req_duration{scenario:${name}}`].values;
    const failed = data.metrics[`http_req_failed{scenario:${name}}`].values;
    const requests = data.metrics[`http_reqs{scenario:${name}}`].values.count;
    out.scenarios[name] = {
      requests, requests_per_second: requests / SECONDS,
      p50_ms: latency.med, p95_ms: latency['p(95)'], p99_ms: latency['p(99)'], max_ms: latency.max,
      error_rate: failed.rate,
    };
  }
  return { '/out/k6-summary.json': JSON.stringify(out, null, 2), stdout: JSON.stringify(out, null, 2) };
}
