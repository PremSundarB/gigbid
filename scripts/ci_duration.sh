#!/usr/bin/env bash
# Wall-clock duration of recent GitHub Actions CI runs (requires the gh CLI, authenticated).
# Usage: scripts/ci_duration.sh [number-of-runs]   Output: scripts/out/ci-duration.json
set -euo pipefail
cd "$(dirname "$0")/.."
mkdir -p scripts/out
REPO="$(gh repo view --json nameWithOwner --jq .nameWithOwner)"
gh api "repos/$REPO/actions/runs?per_page=${1:-5}&status=completed" | python3 -c '
import json, sys
from datetime import datetime
parse = lambda s: datetime.fromisoformat(s.replace("Z", "+00:00"))
runs = []
for run in json.load(sys.stdin)["workflow_runs"]:
    runs.append({"id": run["id"], "commit": run["head_commit"]["message"].splitlines()[0],
                 "conclusion": run["conclusion"],
                 "duration_s": (parse(run["updated_at"]) - parse(run["run_started_at"])).total_seconds()})
print(json.dumps(runs, indent=2))
' | tee scripts/out/ci-duration.json
