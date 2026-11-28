#!/usr/bin/env bash
# Operate an already-provisioned, dedicated CloudDeploy demonstration.
set -euo pipefail
: "${AWS_REGION:?set AWS_REGION}" "${EXPECTED_ACCOUNT:?set EXPECTED_ACCOUNT to the approved account ID}"
export AWS_PAGER='' AWS_REGION
account=$(aws sts get-caller-identity --query Account --output text)
[[ "$account" == "$EXPECTED_ACCOUNT" ]] || { echo "AWS account mismatch" >&2; exit 1; }
platform=${PLATFORM_STACK:-clouddeploy-pro}
jobs=${JOBS_STACK:-clouddeploy-jobs}
registry=${ECR_STACK:-clouddeploy-ecr}
resource() {
  local value
  value=$(aws cloudformation describe-stack-resource --stack-name "$1" --logical-resource-id "$2" \
    --query "StackResourceDetail.[ResourceType,PhysicalResourceId]" --output text)
  [[ "${value%%$'\t'*}" == "$3" ]] || { echo "Unexpected stack resource in $1" >&2; return 1; }
  printf '%s\n' "${value#*$'\t'}"
}
delete_stack() {
  aws cloudformation delete-stack --stack-name "$1"
  aws cloudformation wait stack-delete-complete --stack-name "$1"
}
case "${1:-}" in
  start|stop)
    instance=$(resource "$platform" Instance AWS::EC2::Instance)
    rule=$(resource "$jobs" Sweep AWS::Events::Rule)
    if [[ "$1" == start ]]; then
      aws ec2 start-instances --instance-ids "$instance" >/dev/null
      aws ec2 wait instance-status-ok --instance-ids "$instance"
      aws events enable-rule --name "$rule"
    else
      aws ec2 stop-instances --instance-ids "$instance" >/dev/null
      aws ec2 wait instance-stopped --instance-ids "$instance"
      aws events disable-rule --name "$rule"
    fi
    ;;
  teardown)
    [[ "${2:-}" == "delete-$account-$platform" ]] || { echo "Pass delete-ACCOUNT-PLATFORM_STACK to confirm permanent deletion" >&2; exit 2; }
    # Check all stack identities before deleting anything. Include optional
    # dedicated OIDC/budget stacks explicitly. Shared identity providers stay.
    instance=$(resource "$platform" Instance AWS::EC2::Instance)
    bucket=$(resource "$jobs" Images AWS::S3::Bucket)
    zip_bucket=$(aws cloudformation describe-stacks --stack-name "$jobs" \
      --query "Stacks[0].Parameters[?ParameterKey=='WorkerZipBucket'].ParameterValue | [0]" --output text)
    if [[ -n "$zip_bucket" && "$zip_bucket" != None ]]; then
      artifact_stack=${ARTIFACT_STACK:-clouddeploy-artifact}
      [[ "$(resource "$artifact_stack" Artifacts AWS::S3::Bucket)" == "$zip_bucket" ]] || exit 1
    else
      resource "$registry" Repository AWS::ECR::Repository >/dev/null
    fi
    if [[ -n "${OIDC_STACK:-}" ]]; then resource "$OIDC_STACK" GitHubDeployRole AWS::IAM::Role >/dev/null; fi
    if [[ -n "${BUDGET_STACK:-}" ]]; then resource "$BUDGET_STACK" DemoBudget AWS::Budgets::Budget >/dev/null; fi
    if [[ -n "${OIDC_STACK:-}" ]]; then delete_stack "$OIDC_STACK"; fi
    # Store the physical name before detaching the bucket. It also identifies
    # the retained bucket if an interrupted teardown needs manual recovery.
    printf 'Retained bucket to empty after jobs-stack deletion: %s\n' "$bucket"
    delete_stack "$platform"
    # Remove producers/consumers before clearing retained private objects.
    delete_stack "$jobs"
    aws s3api head-bucket --bucket "$bucket" --expected-bucket-owner "$account"
    aws s3 rm "s3://$bucket/" --recursive --only-show-errors --region "$AWS_REGION"
    aws s3api delete-bucket --bucket "$bucket" --expected-bucket-owner "$account"
    if [[ -n "${artifact_stack:-}" ]]; then
      aws s3api head-bucket --bucket "$zip_bucket" --expected-bucket-owner "$account"
      aws s3 rm "s3://$zip_bucket/" --recursive --only-show-errors
      delete_stack "$artifact_stack"
    else
      delete_stack "$registry"
    fi
    aws ssm delete-parameter --name "/$platform/admin-password"
    if [[ -n "${BUDGET_STACK:-}" ]]; then delete_stack "$BUDGET_STACK"; fi
    ;;
  *) echo "Usage: demo.sh start|stop|teardown [delete-ACCOUNT-PLATFORM_STACK]" >&2; exit 2 ;;
esac
