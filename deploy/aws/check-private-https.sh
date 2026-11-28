#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/../.."
cert=$(mktemp)
trap 'rm -f "$cert"' EXIT
docker compose -f docker-compose.yaml -f deploy/aws/compose.private.yaml exec -T caddy cat /data/caddy/pki/authorities/local/root.crt > "$cert"
for path in demo.localhost/ demo.localhost/api/health/ready medialab.demo.localhost/ medialab.demo.localhost/identity; do
  host=${path%%/*}
  curl --noproxy '*' --cacert "$cert" --resolve "$host:443:127.0.0.1" -fsS -o /dev/null -w "$path %{http_code}\n" "https://$path"
done
