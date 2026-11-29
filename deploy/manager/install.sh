#!/usr/bin/env bash
# Explicit operator installation after account eligibility and spending approval.
set -euo pipefail
cd "$(dirname "$0")/../.."
: "${EXPECTED_ACCOUNT:?}" "${ALERT_EMAIL:?}" "${MONTHLY_USD:?Approved budget threshold required}"
[[ "${1:-}" == "install-$EXPECTED_ACCOUNT" ]] || { echo 'Confirm install-ACCOUNT after approving costs.' >&2; exit 2; }
export AWS_PROFILE=clouddeploy-new AWS_REGION=ap-southeast-2 AWS_DEFAULT_REGION=ap-southeast-2 AWS_PAGER=''
unset AWS_ACCESS_KEY_ID AWS_SECRET_ACCESS_KEY AWS_SESSION_TOKEN
awsctl() { aws --profile clouddeploy-new --region ap-southeast-2 "$@"; }
[[ "$(awsctl sts get-caller-identity --query Account --output text)" == "$EXPECTED_ACCOUNT" ]]
[[ "$(awsctl freetier get-account-plan-state --query accountPlanType --output text)" == FREE ]]
revision=$(git rev-parse HEAD)
[[ -z "$(git status --porcelain --untracked-files=normal)" ]]
git merge-base --is-ancestor "$revision" origin/main
scratch=$(mktemp -d)
trap 'rm -rf -- "$scratch"' EXIT
bash deploy/aws/package-worker.sh "$scratch/worker.zip"
python3 -m zipfile -c "$scratch/controller.zip" deploy/manager/controller.py deploy/manager/lifecycle.py
awsctl cloudformation deploy --stack-name kavyr-manager-budget --template-file deploy/aws/budget.yaml --parameter-overrides AlertEmail="$ALERT_EMAIL" MonthlyUSD="$MONTHLY_USD" --no-fail-on-empty-changeset
awsctl cloudformation deploy --stack-name kavyr-manager-assets --template-file deploy/manager/assets.yaml --no-fail-on-empty-changeset
bucket=$(awsctl cloudformation describe-stacks --stack-name kavyr-manager-assets --query "Stacks[0].Outputs[0].OutputValue" --output text)
awsctl cloudformation deploy --stack-name kavyr-manager-provision --template-file deploy/manager/provision-role.yaml --parameter-overrides ArtifactBucket="$bucket" --capabilities CAPABILITY_IAM --no-fail-on-empty-changeset
PROVISION_ROLE=$(awsctl cloudformation describe-stacks --stack-name kavyr-manager-provision --query 'Stacks[0].Outputs[0].OutputValue' --output text)
for file in worker.zip controller.zip platform.yaml jobs.yaml; do
  path="$scratch/$file"
  [[ -e "$path" ]] || path="deploy/aws/$file"
  if ! awsctl s3api head-object --bucket "$bucket" --key "$revision/$file" >/dev/null 2>&1; then
    awsctl s3api put-object --bucket "$bucket" --key "$revision/$file" --body "$path" --expected-bucket-owner "$EXPECTED_ACCOUNT" --if-none-match '*' >/dev/null
  fi
done
awsctl cloudformation deploy --stack-name kavyr-manager --template-file deploy/manager/manager.yaml --capabilities CAPABILITY_IAM --parameter-overrides Assets="$bucket" Revision="$revision" ProvisionRole="$PROVISION_ROLE" LoginPrefix="kavyr-$EXPECTED_ACCOUNT" --no-fail-on-empty-changeset
awsctl cloudformation describe-stacks --stack-name kavyr-manager --query 'Stacks[0].Outputs'
