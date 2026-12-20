#!/usr/bin/env bash
# Runs every Jest suite with coverage (integration tests use an in-memory MongoDB 7) and summarizes counts.
# Output: scripts/out/test-metrics.json
set -euo pipefail
cd "$(dirname "$0")/.."
mkdir -p scripts/out
(cd api && npx jest --coverage --json --outputFile=../scripts/out/jest-results.json >/dev/null 2>&1)
node -e '
const results = require("./scripts/out/jest-results.json");
const coverage = require("./api/coverage/coverage-summary.json").total;
const count = (part) => results.testResults.filter((s) => s.name.includes(`/test/${part}/`))
  .reduce((n, s) => n + s.assertionResults.length, 0);
const out = {
  node: process.version,
  unitTests: count("unit"), integrationTests: count("integration"),
  totalTests: results.numTotalTests, failed: results.numFailedTests,
  linesPct: coverage.lines.pct, linesCovered: coverage.lines.covered, linesTotal: coverage.lines.total,
  statementsPct: coverage.statements.pct, branchesPct: coverage.branches.pct, functionsPct: coverage.functions.pct,
};
require("fs").writeFileSync("scripts/out/test-metrics.json", JSON.stringify(out, null, 2));
console.log(JSON.stringify(out, null, 2));
'
