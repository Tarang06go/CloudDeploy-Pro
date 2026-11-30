#!/usr/bin/env bash
set -euo pipefail
[[ ${#2} -le 4096 ]] || { echo 'Payload exceeds command limit' >&2; exit 2; }
cd /opt/clouddeploy-pro
case "$1" in
  initialize)
    # Wait for cloud-init to finish installing the platform before changing its configuration.
    systemctl cat clouddeploy-pro.service >/dev/null
    if [[ ! -f /etc/clouddeploy-pro/jobs-enabled ]]; then
      touch /etc/clouddeploy-pro/jobs-enabled
      systemctl restart clouddeploy-pro.service >&2
    else
      # A timed-out SSM client may leave systemd building the same release.
      systemctl start clouddeploy-pro.service >&2
    fi
    docker build --build-arg NEXT_PUBLIC_API_BASE_URL=/api --target medialab -t localhost/clouddeploy-pro-medialab:demo . >&2
    image=$(docker image inspect -f '{{.Id}}' localhost/clouddeploy-pro-medialab:demo)
    docker compose exec -T -e TEST_API_URL=http://api:3001 -e DEMO_IMAGE_ID="$image" api node --input-type=module - < scripts/medialab.mjs >&2
    ;;
  probe|guest|admin) ;;
  *) exit 2 ;;
esac
if [[ "$1" == admin ]] && [[ $(printf '%s' "$2" | tr '_-' '/+' | base64 -d | jq -r '.action') == appDetails ]]; then
  exec bash deploy/manager/public-url.sh "$2"
fi
exec docker compose exec -T api node --input-type=module - "$1" "$2" < deploy/manager/host.mjs
