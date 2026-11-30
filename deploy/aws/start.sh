#!/bin/bash
set -euo pipefail
umask 077
cd "$(dirname "$0")/../.."
source /etc/clouddeploy-pro/settings
export AWS_REGION DOMAIN NODE_ENV=production
aws_host() { docker run --rm --network host -e AWS_REGION amazon/aws-cli:2.27.50 "$@"; }
ADMIN_PASSWORD=$(aws_host ssm get-parameter --with-decryption --name "/$STACK_NAME/admin-password" --query Parameter.Value --output text)
install -d -m 700 /var/lib/clouddeploy-pro
for key in session-secret postgres-password github-webhook-secret; do
  file=/var/lib/clouddeploy-pro/$key
  if [[ ! -s "$file" ]]; then openssl rand -hex 32 > "$file"; fi
done
SESSION_SECRET=$(cat /var/lib/clouddeploy-pro/session-secret)
POSTGRES_PASSWORD=$(cat /var/lib/clouddeploy-pro/postgres-password)
export ADMIN_PASSWORD SESSION_SECRET POSTGRES_PASSWORD
GITHUB_WEBHOOK_SECRET=$(cat /var/lib/clouddeploy-pro/github-webhook-secret)
repo_url=$(git remote get-url origin)
TRUSTED_REPOSITORIES=${TRUSTED_REPOSITORIES:-${repo_url%.git}}
export GITHUB_WEBHOOK_SECRET TRUSTED_REPOSITORIES
export APP_MEMORY_MB=256 MAX_PROJECTS=5 DATABASE_POOL_MAX=5 AUTO_STOP_IDLE_MINUTES=30
export APP_DOMAIN="$DOMAIN" APP_PUBLIC_HOST=localhost WEB_ORIGIN=http://localhost:3000 SECURE_COOKIES=false
export NEXT_PUBLIC_API_BASE_URL=/api
files=(-f docker-compose.yaml)
if [[ "$STACK_NAME" == kavyr-demo-*-host ]]; then
  bash deploy/aws/install-builder.sh
  export KAVYR_BUILDER_SOCKET="/run/user/$(id -u kavyr-build)/docker.sock"
  files+=(-f deploy/aws/compose.builder.yaml)
fi
if [[ -n "$DOMAIN" ]]; then
  export APP_PUBLIC_HOST="$DOMAIN" WEB_ORIGIN="https://$DOMAIN" SECURE_COOKIES=true
  files+=(-f deploy/aws/compose.proxy.yaml)
else
  export APP_DOMAIN=demo.localhost APP_PUBLIC_HOST=demo.localhost WEB_ORIGIN=https://demo.localhost SECURE_COOKIES=true
  files+=(-f deploy/aws/compose.private.yaml)
fi
if [[ -e /etc/clouddeploy-pro/jobs-enabled ]]; then
  outputs=$(aws_host cloudformation describe-stacks --stack-name "$JOBS_STACK" --query 'Stacks[0].Outputs' --output json)
  output() { jq -er --arg k "$1" '.[] | select(.OutputKey==$k) | .OutputValue' <<< "$outputs"; }
  JOBS_BUCKET=$(output Bucket)
  JOBS_TABLE=$(output Table)
  JOBS_QUEUE_URL=$(output QueueUrl)
  output ApiRoleArn > /etc/clouddeploy-pro/jobs-role
  export JOBS_BUCKET JOBS_TABLE JOBS_QUEUE_URL
  bash deploy/aws/refresh-credentials.sh
  install -m 0644 deploy/aws/clouddeploy-credentials.{service,timer} /etc/systemd/system/
  systemctl daemon-reload
  systemctl enable --now clouddeploy-credentials.timer
  files+=(-f deploy/aws/compose.jobs.yaml)
fi
docker compose "${files[@]}" up -d --build
curl -fsS --retry 30 --retry-all-errors --retry-delay 2 http://127.0.0.1:3001/health/ready
