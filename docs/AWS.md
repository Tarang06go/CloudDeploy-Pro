# AWS demonstration runbook

The intended independent repository is `Tarang06go/clouddeploy-pro`. Publication rights for the reused original code and assets are recorded in PROVENANCE.md. The EC2 bootstrap clones an HTTPS-readable repository. Use a dedicated demo account, a default VPC with public IPv4 egress, and one region for all stacks.

1. Check the Billing console's remaining credits and expiration. Set a budget notification before provisioning. Use the Sydney rehearsal estimate below. Add ECR, Lambda, S3, SQS, DynamoDB, logs, metrics and transfer. Standard CPU credits bound surplus CPU charges. A budget alert does not cap spending. [EC2](https://aws.amazon.com/ec2/instance-types/t3/) · [EBS](https://aws.amazon.com/ebs/pricing/) · [IPv4](https://aws.amazon.com/vpc/pricing/)
2. Create a SecureString named `/<platform-stack>/admin-password` using the default SSM key. Deploy `deploy/aws/platform.yaml` with IAM capability, the independently owned RepoUrl, branch main and JobsStackName. Use an empty Domain for Session Manager access. For public HTTPS, set Domain and point its A record and wildcard A record at the ElasticIp output. Additional Compose service hostnames need DNS coverage too.
3. For a ZIP worker, use the private S3 procedure below. For a container worker, deploy deploy/aws/ecr.yaml first. Its RepositoryArn and RepositoryUri outputs identify the immutable private registry. Build and push the worker image after expense approval with `docker buildx build --platform linux/amd64 --provenance=false --target job-lambda -t "$ECR_URI:demo" --push .` after authenticating to ECR. Deploy `deploy/aws/jobs.yaml` with the digest-qualified WorkerImageUri, HostRoleArn platform output, and exact MediaLabOrigin. Queue workers have maximum concurrency two per event source, a 30-second timeout, four receives before redrive and bounded retention.
4. Through Session Manager, create `/etc/clouddeploy-pro/jobs-enabled` and restart `clouddeploy-pro.service`. The host retrieves stack outputs and assumes the API role. A timer refreshes temporary credentials in an API-only mount. Build MediaLab on the host with `docker build --target medialab -t localhost/clouddeploy-pro-medialab:demo .` and create an image project named medialab with container port 8080 from the dashboard. Set MediaLabOrigin to its assigned URL.
5. For domain-free HTTPS the private Caddy override listens on host loopback port 443. From an authenticated SSM shell on the host run `docker compose -f docker-compose.yaml -f deploy/aws/compose.private.yaml exec -T caddy cat /data/caddy/pki/authorities/local/root.crt` in /opt/clouddeploy-pro. Copy only this public certificate to the reviewer over the authenticated session and trust it in a dedicated browser profile. Use https://demo.localhost/, https://demo.localhost/api/health/ready and https://medialab.demo.localhost/. Configure MediaLabOrigin as https://medialab.demo.localhost. Keep the SSM tunnel open using `aws ssm start-session --target INSTANCE_ID --document-name AWS-StartPortForwardingSession --parameters '{"portNumber":["443"],"localPortNumber":["443"]}'`. One tunnel carries all three routes. This requires the Session Manager plugin.
6. To enable manual GitHub deployment, set CreateGitHubProvider=true on a fresh account with no GitHub provider; reuse an existing provider otherwise, deploy `deploy/aws/github-deploy.yaml` for the exact owner, repo and stack, and set repository variables DEPLOY_ROLE_ARN, AWS_REGION and STACK_NAME. Read the exact subject prefix with `gh api repos/OWNER/REPO/actions/oidc/customization/sub`. Use its owner and repository segments for GitHubOrg and GitHubRepo. Immutable subjects include both numeric IDs. Set WorkerRepositoryArn and EcrStackName on the OIDC stack and repository variables WORKER_PUSH_ROLE_ARN and ECR_STACK to enable the manual worker publication workflow. The digest it prints is WorkerImageUri for the jobs stack. Protect main. The deployment workflow requires workflow_dispatch on main after both check jobs pass. A green hosted run and actual Lambda invocation require external approval.
7. For teardown, export any data you intend to retain. Empty the dedicated image bucket before deleting the jobs stack. Delete the platform and OIDC role stacks, the dedicated ECR images followed by the ECR stack and the admin SecureString. Check CloudFormation deletion events and Billing for residual storage, log groups, IP addresses and snapshots. Stopping EC2 alone leaves storage, the jobs schedule and any reserved IP billable.

## Short demonstration cost

### Private S3 worker package

From the repository root on Linux, run the following in the approved account and region.
Use a fresh jobs stack when changing Lambda package type. Existing image deployments
continue to accept a digest-qualified `WorkerImageUri`.

```bash
set -euo pipefail
export AWS_PROFILE=clouddeploy-new AWS_REGION=ap-southeast-2
aws sts get-caller-identity
bash deploy/aws/package-worker.sh /tmp/clouddeploy-worker.zip
aws cloudformation deploy --stack-name clouddeploy-artifact --template-file deploy/aws/artifact.yaml
bucket=$(aws cloudformation describe-stacks --stack-name clouddeploy-artifact --query 'Stacks[0].Outputs[0].OutputValue' --output text)
key="worker/$(sha256sum /tmp/clouddeploy-worker.zip | cut -d' ' -f1).zip"
aws s3api put-object --bucket "$bucket" --key "$key" --body /tmp/clouddeploy-worker.zip --server-side-encryption AES256 --if-none-match '*'
role=$(aws cloudformation describe-stacks --stack-name clouddeploy-pro --query "Stacks[0].Outputs[?OutputKey=='HostRoleArn'].OutputValue | [0]" --output text)
aws cloudformation deploy --stack-name clouddeploy-jobs --template-file deploy/aws/jobs.yaml --capabilities CAPABILITY_IAM \
  --parameter-overrides WorkerZipBucket="$bucket" WorkerZipKey="$key" HostRoleArn="$role" MediaLabOrigin=https://medialab.demo.localhost
```

The worker uses Node.js 22, x86-64 Linux sharp binaries and the same handler as the container image. The artifact bucket blocks public access and expires objects after seven days. Re-upload the saved ZIP before a later deployment if its object expired. The teardown script recognizes the ZIP bucket from the jobs stack.

To repeat the worker measurement, build the workspace packages and export `JOBS_BUCKET`, `JOBS_TABLE` and `JOBS_QUEUE_URL` from the jobs stack outputs. Use temporary credentials for the approved rehearsal account and run `node deploy/aws/benchmark-worker.mjs`. The script creates nine jobs in a new project namespace. Allow five minutes for the intentional SQS retry. The two measured workstation runs took 11.098 s and 12.173 s for eight parallel successful uploads and downloads each. CloudWatch recorded 18 completions across those batches and the two retry cases.

Keep development on the local stack. For a hosted rehearsal, create the t3.small host and jobs stack just for the session and tear them down afterward. See the regional cost calculation below. The t3.micro costs less per hour but has only 1 GiB RAM and has not been validated for the complete build and simultaneous releases. Neither estimate assumes credits. Confirm credit amount, eligible services, expiration and regional pricing before approving a spend limit.

## Two-hour cloud rehearsal

Deploy the budget stack first, once account eligibility and spending approval are recorded. Use the approved gross USD amount and an operator email. The monthly ACTUAL alerts at 50% and 100% include tax and exclude credits and refunds. They cover the entire account and can arrive after usage. Put a two-hour teardown reminder on the operator calendar. Check Billing Credits for service exclusions, remaining balance and expiry, and check the Free Tier account plan before deployment.

Use the existing EC2, encrypted gp3 and on-host PostgreSQL stack in ap-southeast-2 with no custom domain. The private S3 bucket expires images after seven days, DynamoDB expires job items, Lambda and SQS event sources limit concurrency, and worker logs expire after seven days. The Sydney account reports five concurrent Lambda executions. Each SQS mapping caps concurrency at two and scheduled recovery uses the regional pool. Use the README recording as the public recruiter demo and a supervised SSM session for live operation. Keep the write-capable dashboard and shared MediaLab project private.

From a shell with the authenticated AWS CLI, set AWS_PROFILE, AWS_REGION and EXPECTED_ACCOUNT. Set PLATFORM_STACK, JOBS_STACK and ECR_STACK if their names differ from the script defaults. Run these only after the appropriate approval.

- Start an existing demo with `bash deploy/aws/demo.sh start`. Wait for platform readiness through the private tunnel.
- Stop it with `bash deploy/aws/demo.sh stop`. This stops EC2 and disables scheduled upload recovery. Previously queued jobs can still execute. EBS, ECR images, S3 objects, CloudWatch logs and metrics, DynamoDB storage and any allocated Elastic IP can still incur charges. Stopping provides no zero-cost guarantee.
- For permanent teardown, export anything that must survive and set OIDC_STACK and BUDGET_STACK to any dedicated stacks to remove. Run `bash deploy/aws/demo.sh teardown "delete-$EXPECTED_ACCOUNT-$PLATFORM_STACK"` with PLATFORM_STACK explicitly set. This deletes the database disk, job state, outputs, worker images, dedicated roles and the platform password parameter. It retains the shared account OIDC provider. The jobs template deliberately retains its bucket on stack deletion so the script can empty and delete it after all workers are gone. The script prints its name before deletion. If interrupted, use CloudFormation events and that name to finish remaining steps and confirm the retained bucket is gone. Check Billing again after usage posts.

Cloud results and recruiter links belong in the README after an authenticated rehearsal. The README records measured results by environment.

## Archived preflight on the previous account, 28 November 2026

STS authenticated successfully in us-east-1. The Free Tier API returned FREE / NOT_STARTED. EC2, S3, SQS, DynamoDB, CloudFormation, Systems Manager and CloudWatch Logs returned subscription or opt-in errors. Organization policy explicitly denied the Lambda account-settings and ECR repository reads. Recheck after activation. A successful identity check or positive credit balance alone does not establish service access. No resources were provisioned and no cloud benchmark was recorded.

## Sydney deployment environment

Set AWS_PROFILE=clouddeploy-new and AWS_REGION=ap-southeast-2. Confirm the expected account with STS before calling demo.sh. Set the GitHub repository variable AWS_REGION explicitly. The private host defaults the repository allowlist to its own checkout and keeps its webhook signing secret at /var/lib/clouddeploy-pro/github-webhook-secret on the host. Use the same secret for the temporary GitHub push hook and remove the hook after the rehearsal. A private SSM endpoint alone cannot receive an internet webhook.

The Sydney preflight verified the default VPC, selected Ubuntu AMI, EC2 dry run, service reads, five CloudFormation template validations and regional Lambda quota. No stack was created by these checks.

### Two-hour Sydney cost model (USD, before credits and tax)

| Item | Assumption | Estimated cost |
|---|---|---:|
| EC2, Linux on demand | t3.small at $0.0264/hour for two hours | $0.05280 |
| gp3 and public IPv4 | 20 GiB at $0.096/GiB-month, one address at $0.005/hour; 730-hour storage month | $0.01526 |
| Thumbnail demonstration | 200 Lambda requests totaling 100 GB-seconds, 1,000 each of SQS standard requests and DynamoDB read/write units, 100 S3 writes, up to 2 GB of ECR images | ~$0.004 |
| CloudWatch | 0.05 GB ingested at $0.67/GB and two custom metrics active for two hours | ~$0.035 |

The modeled total rounds to **$0.11**. This assumes same-region processing, sample-sized downloads, prompt teardown, standard CPU credits and no paid add-ons. Internet egress, longer retention, additional calls, tax and unrelated account activity can change the invoice. The proposed $1 rehearsal ceiling requires operator approval. Budget alerts can arrive after consumption. No AWS workload cost has been measured.

Rates come from the [AWS Sydney EC2 and gp3 offer](https://pricing.us-east-1.amazonaws.com/offers/v1.0/aws/AmazonEC2/current/ap-southeast-2/index.csv), [public IPv4 pricing](https://aws.amazon.com/vpc/pricing/), and the AWS regional offers for Lambda, ECR, SQS, S3, DynamoDB and CloudWatch.

For the supervised signed-push rehearsal, tunnel loopback port 3001 through Session Manager to an unused workstation port. Use the official GitHub CLI webhook forwarding extension on the personal repository, limited to push events and directed at the specific project webhook path. Configure its secret to match the host-generated secret, keep the tunnel and forwarder active during the test, and remove the temporary hook afterward. Record the delivery ID and verify that the live deployment commit equals the pushed SHA. [GitHub webhook forwarder](https://github.com/cli/gh-webhook)
