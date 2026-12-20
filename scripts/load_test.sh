#!/usr/bin/env bash
# Runs the k6 load test against the API inside the compose network (no nginx hop).
# Prerequisite: a fresh stack with the bid rate limit raised, because each freelancer sends far more than 30
# bids a minute:  docker compose down -v && BID_RATE_LIMIT_PER_MINUTE=1000000 docker compose up -d
# Output: scripts/out/k6-summary.json
set -euo pipefail
cd "$(dirname "$0")/.."
mkdir -p scripts/out
docker run --rm --network "$(basename "$PWD")_default" \
  -v "$PWD/load:/scripts:ro" -v "$PWD/scripts/out:/out" \
  -e BASE_URL=http://api:4000 -e VUS="${VUS:-50}" -e DURATION="${DURATION:-30s}" -e PROJECTS="${PROJECTS:-4000}" \
  grafana/k6:latest run --quiet /scripts/gigbid.js
