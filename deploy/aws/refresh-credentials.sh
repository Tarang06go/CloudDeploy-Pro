#!/bin/bash
set -euo pipefail
source /etc/clouddeploy-pro/settings
export AWS_REGION
dir=/var/lib/clouddeploy-pro/job-session
install -d -o 1000 -g 1000 -m 0750 "$dir"
umask 077
temp=$(mktemp "$dir/session.XXXXXX")
trap 'rm -f "$temp"' EXIT
docker run --rm --network host -e AWS_REGION amazon/aws-cli:2.27.50 sts assume-role \
  --role-arn "$(cat /etc/clouddeploy-pro/jobs-role)" --role-session-name clouddeploy-api \
  --duration-seconds 3600 --output json | jq -e '.Credentials + {Version:1}' > "$temp"
chown 1000:1000 "$temp"
mv -f "$temp" "$dir/session.json"
echo -e '[default]\ncredential_process = cat /run/clouddeploy-aws/session.json' > "$dir/config"
chown 1000:1000 "$dir/config"
