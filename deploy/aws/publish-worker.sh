#!/usr/bin/env bash
# Run manually after approval, with AWS_REGION and ECR_STACK exported.
set -euo pipefail
cd "$(dirname "$0")/../.."
: "${AWS_REGION:?}" "${ECR_STACK:?}"
git diff --quiet HEAD && [[ -z "$(git ls-files --others --exclude-standard)" ]] || { echo "Commit worker inputs before publishing" >&2; exit 1; }
repo=$(aws cloudformation describe-stacks --stack-name "$ECR_STACK" --query "Stacks[0].Outputs[?OutputKey=='RepositoryUri'].OutputValue | [0]" --output text)
[[ "$repo" =~ ^[0-9]{12}\.dkr\.ecr\.[a-z0-9-]+\.amazonaws\.com/.+ ]] || exit 1
sha=$(git rev-parse HEAD)
registry=${repo%%/*}
digest() { aws ecr describe-images --repository-name "${repo#*/}" --image-ids "imageTag=$sha" --query 'imageDetails[0].imageDigest' --output text; }
if ! id=$(digest 2>/dev/null); then
  config=$(mktemp -d)
  trap 'rm -f "$config/config.json"; rmdir "$config" || true' EXIT
  aws ecr get-login-password | docker --config "$config" login --username AWS --password-stdin "$registry"
  docker --config "$config" buildx build --platform linux/amd64 --provenance=false --sbom=false --target job-lambda -t "$repo:$sha" --push .
  id=$(digest)
fi
[[ "$id" =~ ^sha256:[0-9a-f]{64}$ ]]
echo "$repo@$id"
