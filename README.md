# Kavyr — Infrastructure, on demand.

[![CI](https://github.com/Tarang06go/CloudDeploy-Pro/actions/workflows/ci.yml/badge.svg)](https://github.com/Tarang06go/CloudDeploy-Pro/actions/workflows/ci.yml) ![TypeScript](https://img.shields.io/badge/TypeScript-3178C6?logo=typescript&logoColor=white) ![Docker](https://img.shields.io/badge/Docker-2496ED?logo=docker&logoColor=white) ![PostgreSQL](https://img.shields.io/badge/PostgreSQL-4169E1?logo=postgresql&logoColor=white) ![AWS Lambda](https://img.shields.io/badge/AWS_Lambda-FF9900?logo=awslambda&logoColor=white)

**From code to cloud.** Manage Docker releases, inspect runtime activity and run thumbnail jobs from a private developer workspace.

[Open dashboard](https://tarang06go.github.io/CloudDeploy-Pro/workspace/) · [Explore the public playground](https://tarang06go.github.io/CloudDeploy-Pro/#explorer) · [Watch the local walkthrough](docs/images/demo.gif) · [Private AWS deployment guide](docs/AWS.md)

The GitHub Pages showcase serves static files. Its release replay uses recorded Sydney measurements, and its sample thumbnail runs entirely in the visitor’s browser. The private workspace uses the configured backend for deployments, health checks and processing.

![Kavyr product showcase](docs/images/showcase.png)

The seven-section dashboard is hosted independently on GitHub Pages. The Sydney environment manager stays online when workload resources are released. Invited users sign in with MFA. Administrators can launch a timed session, and guests can deploy the approved reference application and process images during that session. [Environment manager setup](docs/ENVIRONMENTS.md) · [Operating costs](docs/ON-DEMAND-COSTS.md)

## Deploy a repository online

Sign in to the [workspace](https://tarang06go.github.io/CloudDeploy-Pro/workspace/) as an administrator, launch a timed session under Infrastructure and wait for **ready**. In **Applications**, paste a public GitHub repository URL and choose **Deploy repository**. The selected release shows its build log, commit, health and temporary HTTPS link. Guests can deploy only the thumbnail reference client.

Kavyr uses a repository's Compose file or Dockerfile first, then generates a recipe for supported Node, React/Vite, Next.js, Python, Java or static web apps. Build overrides select an application directory, Dockerfile or port. Use the environment editor for runtime configuration and redeploy to apply it. [Supported layouts, isolation and troubleshooting](docs/ENVIRONMENTS.md#repository-applications)

### Live AWS acceptance run, November 30, 2026

An administrator deployed all four repositories from the hosted dashboard in Sydney. Edge received HTTP 200 and rendered each application through its own temporary HTTPS URL. Times below run from release creation to completion, rounded to the nearest second.

| Repository | Commit | Build path | Time |
|---|---|---|---:|
| [render-examples/flask-hello-world](https://github.com/render-examples/flask-hello-world/tree/facfc73c4) | `facfc73c4` | Generated Flask / Gunicorn recipe | 22 s |
| [render-examples/express-hello-world](https://github.com/render-examples/express-hello-world/tree/039c34770) | `039c34770` | Generated Express recipe | 34 s |
| [SafdarJamal/vite-template-react](https://github.com/SafdarJamal/vite-template-react/tree/480dc9128) | `480dc9128` | Generated Vite build and static server | 34 s |
| [docker/welcome-to-docker](https://github.com/docker/welcome-to-docker/tree/68c1b9f87) | `68c1b9f87` | Repository Dockerfile | 539 s |

Flask redeployed in 13 seconds with a new environment variable. Rollback took 6 seconds and restored the previous configuration. The same public URL served the app after both changes. Mobile Edge ran the Vite app and incremented its counter. An invited guest received HTTP 403 for all five administrator repository operations. The remaining framework recipes have local test coverage; this run exercised the four repositories above.

![A live Vite release in the hosted Kavyr Applications dashboard](docs/images/hosted-repository.png)

## Run the demo

On Windows, run `.\scripts\up.ps1` from the repository in PowerShell, including after a restart. The launcher checks Docker as the default Ubuntu WSL user. If the native engine is unavailable, it starts its systemd service and repairs missing Docker group membership for a group-owned socket. On Docker Desktop installations, enable Ubuntu WSL integration. The launcher reuses this checkout’s Compose project, volumes and existing `.env` and keeps WSL awake. Docker group membership grants administrative access to that engine.

From Linux or Ubuntu WSL with Docker Engine, Compose v2 and Buildx, run:

```sh
bash scripts/up.sh
```

Open [the private workspace](http://localhost:3000), then [Compute](http://localhost:3000/compute) for the integrated MediaLab playground. The launcher also prints the standalone reference-client URL. Select **Generate thumbnail** to process the sample, or upload a JPEG, PNG or WebP. The result includes the measured processing time and a signed download link. The local stack uses Moto, runs the production processing code and requires no AWS account. The emulator's state is ephemeral.

## Using the workspace

- **Applications and Deployments** show repository or image sources, environment settings, the current traffic target and candidate, release history, build output and rollback controls. Select an application to operate on it.
- **Compute** embeds the running MediaLab reference client. Upload the sample or a local image, follow job state, compare the result and download its PNG. The execution list shows durations and attempts. Queue figures count job states returned on the latest project pages.
- **Observability and Infrastructure** show sampled container memory, cumulative CPU time, runtime logs, dependency checks and the configured compute region. **Settings** reports session and webhook configuration without exposing secret values.

Use Ctrl+K or ⌘K to jump between sections. The sidebar stores the appearance preference in the current browser.

Select a day on the workspace release chart to inspect deployment counts. On the public site, switch the topology between deployment and compute, step through the recorded release outcomes, or generate a sample entirely in your browser. Animated paths illustrate routing. Runtime health and execution measurements come from the private workspace.

## Architecture

```mermaid
flowchart LR
  UI[Next.js dashboard] --> API[Express management API]
  GH[Signed GitHub push] --> API
  API --> DB[(PostgreSQL)]
  DB <--> EX[Deployment executor]
  EX --> DE[Docker Engine]
  GW[Release gateway] --> API
  GW --> ML[MediaLab release]
  ML --> GW
  API --> DDB[(DynamoDB jobs)]
  Browser -->|Presigned upload| S3[(Private S3)]
  API --> SQS
  SQS --> Worker[Lambda thumbnail worker]
  Worker --> S3
  Worker --> DDB
  SQS --> DLQ[Dead-letter queue]
```

Each stateless candidate has a separate container. Readiness must return HTTP 2xx before PostgreSQL switches the active release. Rollback creates a release from the recorded local image and configuration. Compose services with persistent volumes use replacement deployments. The executor owns the Docker socket. The gateway and executor join project networks.

For GitHub push deployments, set the comma-separated `TRUSTED_REPOSITORIES` and a random `GITHUB_WEBHOOK_SECRET`. Configure the project's push webhook at `/api/webhooks/github/<project-id>` with the matching secret and JSON content type. The inbox stores delivery IDs, checks the selected branch head and builds the recorded SHA.

Thumbnail submissions use a project-scoped idempotency key. The API issues a five-minute upload policy for the declared byte length. Processing verifies SHA-256, limits decoded images to 16 MP and writes one deterministic PNG of up to 320 × 320 pixels. Conditional leases and partial batch failures handle concurrent deliveries. A scheduled sweep recovers uploads whose client omitted the dispatch callback. A transactional limit allows 100 new submissions per project per UTC day.

## Verification

Use Node 22+ and pnpm 9.15.9. Set `TEST_DATABASE_URL` to a disposable PostgreSQL database before running tests.

```sh
pnpm install --frozen-lockfile
pnpm typecheck
pnpm test
pnpm build
node scripts/deployment-smoke.mjs
COMPOSE_PROJECT_NAME=clouddeploy-pro node scripts/rollout-benchmark.mjs
node scripts/benchmark-jobs.mjs
```

The rollout benchmark restarts the selected stack's executor. Run it on a disposable stack. Delete projects using the dashboard to remove managed containers and project volumes. Then use `docker compose -f docker-compose.yaml -f compose.local.yaml down` to stop the platform. PostgreSQL data persists.

## AWS verification

**Portfolio summary.** Built Kavyr, a Docker deployment controller and distributed image-processing workspace. A private AWS Sydney rehearsal served 1,237 measured requests without an observed error across rollout, failed-candidate protection, rollback and executor recovery. Implemented a separately hosted dashboard and an invite-only, expiring environment controller. Verified administrator activation, guest deployment and scheduled deletion of the host and worker stacks in Sydney.

The signed GitHub push for [`37ec15a`](https://github.com/Tarang06go/CloudDeploy-Pro/commit/37ec15acca5a3c33354b198dd788a53a698509a1) reached the private controller through a temporary forwarder and SSM tunnel. The live deployment recorded that exact SHA. Edge rendered the authenticated dashboard and generated a 320 × 213 thumbnail in MediaLab. [Cloud browser screenshot](docs/images/aws-medialab.png)

On a private Sydney `t3.small`, the rollout benchmark sampled **1,237 HTTP requests with zero errors** across a healthy release, a deliberately unhealthy candidate, rollback and executor restart. All 897 requests during the failed candidate reached one serving host. Rollback took **11.357 seconds**. The dashboard, API readiness, MediaLab and project identity routes each returned HTTP 200 over verified private HTTPS. Through the MediaLab API, a sample produced a 35,920-byte PNG in **1.786 seconds**, including 137 ms in the worker. [Successful GitHub OIDC deployment](https://github.com/Tarang06go/CloudDeploy-Pro/actions/runs/46178956814)

**On-demand Sydney rehearsal, November 29, 2026.** An administrator launched a 30-minute session from the public dashboard. A guest deployed the reference application and submitted a thumbnail. The worker recorded 137 ms on its first attempt, and the 320 × 213 PNG retrieved from S3 was 35,920 bytes. The guest browser missed the download before expiry. A separate eight-job batch verified signed downloads in **10.723 seconds**, retry on attempt two and duplicate delivery without reprocessing. The scheduler released both workload stacks. [Environment evidence and limitations](docs/ENVIRONMENTS.md)

**Sydney AWS rehearsal.** Eight concurrent sample uploads produced eight verified 320 × 213 PNGs in **11.098 seconds** from the workstation, including S3 upload, SQS delivery, Lambda processing, DynamoDB polling and output download. Withholding one input until the first attempt failed produced a successful SQS retry on attempt two. Two extra messages for a completed job left its timestamp and single attempt unchanged. CloudWatch published completion and duration metrics. The Node.js worker ran from a private S3 ZIP with Linux sharp dependencies. [Reproduction script](deploy/aws/benchmark-worker.mjs)

**Hosted CI.** On an Ubuntu GitHub Actions runner, the Docker integration suite sampled 374 HTTP responses across healthy rollout, rejected candidate, rollback and executor restart with zero errors. Rollback took 924 ms. The same runner processed eight thumbnails in 1.153 seconds using Moto; duplicate replay kept the completed job at one attempt. [Verified workflow run](https://github.com/Tarang06go/CloudDeploy-Pro/actions/runs/46176932900)

## Engineering results

- Implemented health-gated Docker releases and measured 344 continuous local HTTP requests with zero observed errors across deployment, failed readiness, rollback and executor restart. Rollback took 2.047 seconds in that run.
- Built and validated a thumbnail pipeline on S3, SQS, Lambda and DynamoDB, producing eight verified PNGs in 11.098 seconds and recovering from a missing input on the second attempt.

This is a single-host trusted-operator project. Root access to Docker implies host control. Database administrators can read project configuration. Logs can contain arbitrary application output, including transformed secrets. Production requires an admin password and a session-signing secret. Restrict access to MediaLab because its visitors share a project and can see that project's processing history.

See [verification evidence](PROGRESS.md), [AWS deployment](docs/AWS.md) and [upstream provenance](docs/PROVENANCE.md).

## Design decisions

| Question | Design choice and evidence |
|---|---|
| When does traffic switch? | Only after a deployment-specific container passes HTTP readiness and PostgreSQL commits the live pointer. During the failed rollout, all 139 sampled responses came from the previous release. |
| What happens if dispatch crashes? | The service sends before marking the job queued. A sweep can send again. A conditional processing lease and deterministic output key make the redelivery safe. |
| What would fail on a host outage? | Application serving, Docker image availability and PostgreSQL depend on one host. Restart reconciliation covers process restarts. Multi-host availability and off-host database recovery require additional infrastructure. |

## Troubleshooting

If the Windows dashboard is offline, run the launcher and check its printed project URL. In Ubuntu, run `docker compose ls` to identify this checkout’s stack, then inspect `docker compose -p STACK -f docker-compose.yaml -f compose.local.yaml ps`. The API readiness endpoint reports database and executor status. A missing thumbnail result is a separate failure path: inspect job-worker logs locally, or the Lambda log group, retry count and dead-letter state on AWS.

## Demo recording

![Local workspace walkthrough showing Overview, Compute, a completed thumbnail and Deployments](docs/images/demo.gif)

## Demo screenshots

![Compute playground after processing and downloading a thumbnail](docs/images/medialab.png)

![Workspace overview with real release counts, memory use and application health](docs/images/dashboard.png)
