#!/usr/bin/env bash
# Runs one measurement script in a Node 20 container on the compose network, so it reads the same clock as the
# API and MongoDB. Prerequisite: the stack is up with the bid rate limit raised (the scripts send many bids per
# user per minute):  BID_RATE_LIMIT_PER_MINUTE=1000000 docker compose up -d
# Usage: scripts/measure.sh deadline-race|winner-correctness|idempotency|fanout   Output: scripts/out/<name>.json
set -euo pipefail
cd "$(dirname "$0")/.."
docker run --rm --network "$(basename "$PWD")_default" \
  -v "$PWD/scripts:/scripts" -w /scripts \
  -e API_URL=http://api:4000 -e MONGO_URL=mongodb://mongo:27017/gigbid \
  -e RUNS -e PROJECTS -e WINDOW_MS -e AUCTIONS -e COPIES -e CLIENTS -e BIDS \
  node:20-alpine sh -c "npm ci --silent --no-audit --no-fund && node $1.mjs"
