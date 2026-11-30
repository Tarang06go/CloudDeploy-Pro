#!/usr/bin/env bash
set -euo pipefail
# Only repository applications, verified by the authenticated platform API, get public ingress.
result=$(docker compose exec -T api node --input-type=module - admin "$1" < deploy/manager/host.mjs)
host=$(jq -r '.hostname // empty' <<<"$result")
id=$(jq -r '.id // empty' <<<"$result")
if [[ ! "$host" =~ ^[a-z][a-z0-9-]{1,29}\.demo\.localhost$ || ! "$id" =~ ^[a-f0-9-]{36}$ ]]; then
  echo "$result"; exit
fi
name="kavyr-url-$id"
if ! docker inspect "$name" >/dev/null 2>&1; then
  docker run -d --name "$name" --network container:clouddeploy-pro-gateway --cap-drop ALL --read-only --security-opt no-new-privileges --memory 96m --cpus .25 --pids-limit 64 --log-opt max-size=1m --log-opt max-file=1 --restart unless-stopped cloudflare/cloudflared:2026.11.2 tunnel --no-autoupdate --url http://gateway:8091 --http-host-header "$host" >/dev/null
fi
url=$(docker logs --tail 100 "$name" 2>&1 | grep -Eo 'https://[a-z0-9]+(-[a-z0-9]+)+\.trycloudflare\.com' | tail -1 || true)
jq -c --arg url "$url" '. + {publicUrl:$url}' <<<"$result"
