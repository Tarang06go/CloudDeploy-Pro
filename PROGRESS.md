# Verification record

The implementation is being rebuilt from revision `87b951b`. See the local commit history and the recorded test results below for verified milestones.

## Foundation

Verified on 2026-11-28 with pnpm 9.15.9, PostgreSQL 17, Docker Engine 29.1.3 and Compose 2.40.3 in Ubuntu WSL2. The Linux images installed from the frozen lockfile and started against an empty database. All six packages passed type checks and the production build. All 91 tests passed with real PostgreSQL, including schema creation, transitions and active-deployment uniqueness. The deployment smoke script created an nginx project, fetched the serving page and logs, redeployed, rolled back, stopped, restarted and deleted it. This benchmark exercised replacement deployments only.

## Release verification

With a 250 ms controller interval and a five-second readiness timeout, scripts/rollout-benchmark.mjs observed 94 healthy-rollout requests, 139 failed-rollout requests, 22 rollback requests and 89 during executor restart. Zero HTTP errors across 344 requests. The failed candidate used an unserved port and all 139 responses came from one unchanged hostname. Rollback took 2,047 ms. These are single-host, single-client results. Signed push replay, wrong-branch filtering and stale-event suppression passed through HTTP and PostgreSQL with a controlled branch-head lookup.

## MediaLab and AWS workflow

On 2026-11-28 the one-command setup deployed MediaLab through the project API. A headless Edge run uploaded the bundled sample, verified a rendered 320 × 213 thumbnail, read completed history and checked live Docker measurements on the dashboard. The sample worker reported 33 ms on the first run and 75 ms after restarting WSL. Screenshots capture the repeat run.

The jobs benchmark submitted eight concurrent images, downloaded every PNG and checked dimensions and byte counts. Repeat runs took 1.782 and 2.260 seconds (4.49 and 3.54 jobs/s). The omitted dispatch callback recovered and the duplicate messages left the completed job at one attempt. AWS APIs were emulated locally. All 93 tests passed with PostgreSQL 17, all workspace type checks passed and the Linux production build succeeded. The three CloudFormation templates passed cfn-lint for us-east-1. The Linux x86_64 Lambda image built locally and its handler accepted an empty SQS batch with networking disabled. AWS deployment, account credits, hosted CI and live GitHub webhook delivery remain unverified.

The extended integration run completed eight jobs in 1.645 seconds, rejected an invalid bearer credential, marked a checksum mismatch failed and reconciled a deliberately injected dead-letter message. Automatic AWS redrive was not exercised.

## Publication rehearsal

Verified the rollout and jobs benchmarks, Compose override and four MediaLab assets against Git and disk. No restoration was needed. Windows Edge completed a fresh upload and verified dashboard measurements. The private Caddy configuration returned HTTP 200 under full certificate verification for the dashboard, readiness, MediaLab and identity URLs. The 93-test PostgreSQL-backed suite and four CloudFormation templates passed. Local secrets remained untracked. Gitleaks identified two historical job idempotency fixtures, each excluded by its exact commit/file/rule/line fingerprint. Upstream redistribution permission, the AWS credit balance and live cloud operation are still unverified.

Two consecutive Windows launches returned the same live deployment ID. The published ports stayed on loopback, and gateway port 8090 remained internal.

## Sydney preflight and local regression

AWS authenticated the new profile in ap-southeast-2 and reported an active FREE plan. Regional service reads, five CloudFormation template validations and the EC2 launch dry run succeeded. IAM simulation with Sydney request context allowed the checked regional creation actions. These are preflight checks. Cloud benchmarks and hosted CI remain pending. The Windows launcher, the Edge thumbnail/dashboard check and all 93 local regression tests passed. No workload was provisioned.
