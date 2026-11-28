#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
# Local attestations can change the manifest digest on a cached rebuild.
# Stable digests let Compose keep healthy services and MediaLab keep its release.
export BUILDX_NO_DEFAULT_ATTESTATIONS=1
existing=$(docker inspect -f '{{index .Config.Labels "com.docker.compose.project"}}' clouddeploy-pro-gateway 2>/dev/null || true)
if [[ -n "$existing" && -z "${COMPOSE_PROJECT_NAME:-}" ]]; then
  owner=$(docker inspect -f '{{index .Config.Labels "com.docker.compose.project.working_dir"}}' clouddeploy-pro-gateway)
  if [[ "$owner" != "$(pwd -P)" ]]; then echo "Gateway belongs to another checkout: $owner" >&2; exit 1; fi
  export COMPOSE_PROJECT_NAME="$existing"
fi
stack=(docker compose -f docker-compose.yaml -f compose.local.yaml)
"${stack[@]}" up -d --build
docker build --target medialab -t localhost/clouddeploy-pro-medialab:demo .
image_id=$(docker image inspect -f '{{.Id}}' localhost/clouddeploy-pro-medialab:demo)
"${stack[@]}" exec -T -e TEST_API_URL=http://api:3001 -e DEMO_IMAGE_ID="$image_id" api node --input-type=module - < scripts/medialab.mjs
