#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
stack=(docker compose -f docker-compose.yaml -f compose.local.yaml)
"${stack[@]}" up -d --build
docker build --target medialab -t localhost/clouddeploy-pro-medialab:demo .
"${stack[@]}" exec -T -e TEST_API_URL=http://api:3001 api node --input-type=module - < scripts/medialab.mjs
