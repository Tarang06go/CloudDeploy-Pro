# CloudDeploy Pro — Technical Decisions

**Started:** 2026-11-28  
**Last Updated:** 2026-11-28

---

## Decision Record Format

Each decision follows the ADR (Architecture Decision Record) format:
- **Context** — What situation prompted this decision
- **Decision** — What was chosen
- **Rationale** — Why this choice over alternatives
- **Consequences** — Trade-offs and follow-up work
- **Status** — Proposed / Accepted / Superseded

---

## ADR-001: Monorepo with Turborepo + pnpm Workspaces

**Date:** 2026-11-28  
**Status:** Accepted

### Context
The platform consists of multiple packages (contracts, platform, drivers, api, web) and a reference application (MediaLab). We need fast builds, shared configuration, and independent versioning.

### Decision
Use Turborepo with pnpm workspaces for the monorepo structure.

### Rationale
- **Turborepo**: Intelligent caching, parallel execution, task graph visualization, remote caching ready
- **pnpm**: Fast, disk-efficient, strict dependency resolution, excellent monorepo support
- **Alternatives considered**: Nx (heavier, more opinionated), yarn workspaces (slower), plain npm workspaces (no caching)

### Consequences
- All packages share `tsconfig.base.json`, `eslint.config.js`, `prettier.config.js`
- Build pipeline: `turbo run build` / `turbo run test` / `turbo run typecheck`
- CI can use Turborepo remote caching for faster builds

---

## ADR-002: PostgreSQL for Platform State

**Date:** 2026-11-28  
**Status:** Accepted

### Context
The platform needs to store projects, deployments, job metadata, and serve as the source of truth for the reconciliation controller. Requirements: ACID transactions, advisory locks for leader election, JSONB for flexible schemas, mature ecosystem.

### Decision
Use PostgreSQL (local via Docker, production via RDS or Supabase).

### Rationale
- **Advisory locks**: Native support for controller leader election without extra infrastructure
- **JSONB**: Flexible storage for compose plans, environment variables, job payloads
- **Triggers**: Enforce deployment state machine at database level
- **Mature**: Well-understood, excellent tooling, Supabase/RDS for managed option
- **Alternatives**: SQLite (no advisory locks, no concurrent writers), DynamoDB (no transactions across items, no advisory locks), etcd/Consul (operational complexity)

### Consequences
- Local development uses PostgreSQL in Docker Compose
- Production can use RDS (full control) or Supabase (easier setup, connection pooling)
- Migrations are versioned SQL files in `packages/platform/migrations/`

---

## ADR-003: Docker Engine API (not CLI) for Container Management

**Date:** 2026-11-28  
**Status:** Accepted

### Context
The controller needs to build images, start/stop containers, inspect state, and manage networks/volumes programmatically.

### Decision
Use the Docker Engine API (via `dockerode` or raw HTTP) instead of shelling out to `docker` CLI.

### Rationale
- **Programmatic control**: Structured responses, no parsing CLI output
- **BuildKit support**: `docker buildx build` via API enables modern Dockerfile features (`--mount=type=cache`, `FROM --platform=$BUILDPLATFORM`)
- **No CLI dependency**: Works in minimal containers, no shell injection risks
- **Streaming logs**: Build output streamed directly to API/WebSocket
- **Alternatives**: `docker` CLI (fragile parsing, no streaming), Podman API (compatible but less tested)

### Consequences
- API container needs access to Docker socket (`/var/run/docker.sock`)
- **Security**: In production, use rootless Docker or Podman; never expose socket to user apps
- Local driver implements `Runtime`, `Router`, `Builder` interfaces

---

## ADR-004: BuildKit (`docker buildx build`) for Image Builds

**Date:** 2026-11-28  
**Status:** Accepted

### Context
User applications may use modern Dockerfile features. The platform must build them reliably.

### Decision
Use BuildKit via `docker buildx build --load` for all repository builds.

### Rationale
- **Cache mounts**: `RUN --mount=type=cache` speeds up npm/pip/maven builds significantly
- **Multi-platform**: `FROM --platform=$BUILDPLATFORM` works correctly
- **Build secrets**: `RUN --mount=type=secret` for build-time secrets (not runtime)
- **Parallel builds**: BuildKit parallelizes independent stages
- **Default in Docker 23+**: `docker build` uses BuildKit by default; explicit `buildx` ensures consistency

### Consequences
- Builder container needs Docker CLI with buildx plugin
- Build timeout enforced via `AbortSignal` (15 min default)
- Context size limit (500 MB default) checked before sending to daemon

---

## ADR-005: Caddy for Reverse Proxy and Automatic TLS

**Date:** 2026-11-28  
**Status:** Accepted

### Context
Applications need HTTPS URLs. The platform should handle certificates automatically, including for dynamic subdomains.

### Decision
Use Caddy with on-demand TLS for both local development and AWS deployment.

### Rationale
- **Automatic HTTPS**: ACME/Let's Encrypt integration built-in
- **On-demand TLS**: Certificates issued only when a hostname is first visited (scales to unlimited subdomains)
- **Forward auth**: `/routes/resolve` endpoint lets API control routing per-request
- **Simple config**: Declarative Caddyfile, no reload needed for new routes
- **Local dev**: Self-signed certificates via `mkcert` or Caddy's local CA
- **Alternatives**: Traefik (more complex), nginx + certbot (manual), ALB (AWS-only, no local parity)

### Consequences
- Local: `APP_DOMAIN` unset → `http://localhost:<port>`
- AWS: `APP_DOMAIN=example.com` → `https://<project>.example.com`
- Caddy runs as a sidecar in Docker Compose / on EC2
- API implements `/routes/check` (certificate authorization) and `/routes/resolve` (request routing)

---

## ADR-006: GitHub Actions + OIDC for CI/CD (No Stored Keys)

**Date:** 2026-11-28  
**Status:** Accepted

### Context
The platform must deploy itself to AWS automatically on push to main.

### Decision
Use GitHub Actions with AWS OIDC federation; no long-lived AWS credentials stored.

### Rationale
- **No secrets in repo**: OIDC exchanges short-lived token for AWS role
- **Least privilege**: Deploy role can only `ssm:SendCommand` on platform instance
- **Native integration**: `aws-actions/configure-aws-credentials@v4` handles OIDC
- **Audit trail**: CloudTrail shows which workflow run assumed the role
- **Alternatives**: Stored access keys (risk of leakage), GitHub Environments with secrets (still stores secrets)

### Consequences
- One-time setup: CloudFormation stack `cloud-platform-ci` creates OIDC role
- Deploy workflow: `aws ssm send-command` to run deployment script on instance
- Rollback: Re-run deploy job from earlier workflow run

---

## ADR-007: Reconciliation Controller (No Message Queue)

**Date:** 2026-11-28  
**Status:** Accepted

### Context
Deployments take minutes (clone, build, deploy). The API must respond immediately and process deployments in the background.

### Decision
Use a reconciliation loop inside the API: database = desired state, controller = makes reality match.

### Rationale
- **No queue infrastructure**: PostgreSQL already holds state; no RabbitMQ/SQS/Kafka needed
- **Idempotent steps**: Every controller action checks current state before acting
- **Crash-safe**: Restart reads DB and resumes; no lost work
- **Leader election**: PostgreSQL advisory lock ensures single active controller
- **Horizontal scaling**: Multiple API instances, only one runs controller
- **Alternatives**: BullMQ/Redis (extra infrastructure), Temporal (overkill), AWS Step Functions (vendor lock-in)

### Consequences
- Controller runs every 2 seconds (configurable)
- Processes: pending deployments, settled projects (reconcile desired state), deletions
- Each project processed exclusively (per-project mutex)
- Builds run in background with `AbortSignal` for cancellation

---

## ADR-008: Blue-Green via Health-Gated Container Replacement

**Date:** 2026-11-28  
**Status:** Accepted

### Context
Deployments must not drop traffic. The old version should serve until the new one is healthy.

### Decision
Start new container alongside old one; only switch traffic (router) after health check passes.

### Rationale
- **Zero downtime**: Old container keeps serving during build + deploy of new version
- **Fast rollback**: On failure, old container is already running; just ensure it's healthy
- **Simple**: No complex load balancer weighting; router points to container by name
- **Compose support**: All services started on private network; public service gets URL after health check

### Consequences
- Requires two ports temporarily (or port reuse after old stops)
- Controller keeps previous `live` deployment record for rollback
- Health check timeout (120s default) prevents stuck deployments
- On deploy failure: new container removed, old one restarted if needed

---

## ADR-009: Per-Project SQS + Lambda for Background Jobs

**Date:** 2026-11-28  
**Status:** Accepted

### Context
Deployed applications need to offload async work (image processing, etc.) without managing infrastructure.

### Decision
Each project gets its own SQS queue + DLQ; shared Lambda workers poll all queues.

### Rationale
- **Isolation**: Noisy neighbor can't starve other projects' queues
- **Quotas**: Per-project limits on concurrency, message size, retention
- **Cost**: Pay only for requests + Lambda duration; no idle workers
- **Scaling**: Lambda scales automatically with queue depth
- **DLQ**: Failed messages captured for debugging/replay
- **Alternatives**: Single shared queue (no isolation), ECS Fargate workers (idle cost), self-hosted workers (operational burden)

### Consequences
- Lambda workers use ARM64 Graviton2 for 20% cost savings
- Job metadata in DynamoDB (single-digit ms reads, conditional writes for idempotency)
- S3 for input/output objects with presigned URLs (short-lived, project-scoped)
- CloudWatch metrics per project (queue depth, processing latency, errors)

---

## ADR-010: At-Least-Once Delivery (Not Exactly-Once)

**Date:** 2026-11-28  
**Status:** Accepted

### Context
SQS provides at-least-once delivery. Applications must handle duplicates correctly.

### Decision
Design for at-least-once; use idempotency keys + DynamoDB conditional writes. Never claim exactly-once.

### Rationale
- **Honest semantics**: Exactly-once is impossible in distributed systems without consensus
- **Idempotency keys**: Client generates UUID; server uses `ConditionExpression: attribute_not_exists(idempotencyKey)`
- **Deduplication**: Lambda checks DynamoDB before processing; skips if already seen
- **Handler idempotency**: Built-in handlers (resize, compress) are naturally idempotent
- **Documentation**: Clear in API docs that callers should use idempotency keys

### Consequences
- Job submission requires `idempotencyKey` (client-generated UUID v4)
- Duplicate submissions with same key return existing job
- Lambda visibility timeout (5 min default) handles worker crashes
- DLQ captures messages that exceed max retries

---

## ADR-011: No Docker Socket Exposure to User Apps

**Date:** 2026-11-28  
**Status:** Accepted

### Context
The platform API needs Docker socket access to manage containers. User applications must never get this access.

### Decision
API container runs with Docker socket mounted (as root in dev, rootless in prod). User app containers run with no socket access, no privileged mode, no host network.

### Rationale
- **Docker socket = root on host**: Anyone with socket access can escape containers
- **Compose parser rejects**: `privileged`, `cap_add`, `devices`, `network_mode: host`, `pid: host`, `volumes_from`, host paths
- **Repository mounts**: Folders mounted in compose are copied into image at build time (not runtime mount)
- **Production**: Use rootless Docker/Podman; API runs as unprivileged user

### Consequences
- Local dev: API runs as `user: "0"` with `security_opt: ["label=disable"]` (documented as dev-only)
- Production: Rootless Docker, API as non-root, user apps as non-root
- No `docker.sock` mount in user app containers (enforced by compose parser)

---

## ADR-012: Domain-Independent Local Development

**Date:** 2026-11-28  
**Status:** Accepted

### Context
Not all developers own a domain. The platform must work fully locally without DNS configuration.

### Decision
Local mode uses `http://localhost:<port>` URLs. `APP_DOMAIN` env var enables domain mode (local with mkcert or AWS).

### Rationale
- **Zero config**: `docker compose up` works immediately
- **Progressive enhancement**: Add domain later without code changes
- **Demo friendly**: Temporary HTTPS via Cloudflare Tunnel or ngrok for portfolio demos
- **Caddy handles both**: Same Caddyfile works with or without `APP_DOMAIN`

### Consequences
- Local: `APP_DOMAIN` unset → `http://localhost:8001-8050`
- Local with domain: `APP_DOMAIN=local.example.com` + wildcard DNS → `https://<project>.local.example.com`
- AWS: `APP_DOMAIN=deploy.example.com` → `https://<project>.deploy.example.com`
- Dashboard shows correct URLs in all modes

---

## ADR-013: Structured JSON Logging with Correlation IDs

**Date:** 2026-11-28  
**Status:** Accepted

### Context
Observability requires correlating logs across API, controller, builders, and user apps.

### Decision
All platform components emit JSON lines with `projectId`, `deploymentId`, `jobId`, `traceId` fields.

### Rationale
- **CloudWatch Logs Insights**: Query by `projectId` or `deploymentId`
- **Correlation**: Trace a deployment from webhook → build → deploy → live
- **Structured**: Machine-parseable, no regex needed
- **Redaction**: Log sanitizer removes secrets/PII before output

### Consequences
- Logger wrapper in `@cloud-platform/platform` adds context automatically
- Build logs streamed via `onLog` callback to API → WebSocket → dashboard
- Runtime logs fetched via Docker API → API → dashboard

---

## ADR-014: MediaLab as Reference Application

**Date:** 2026-11-28  
**Status:** Accepted

### Context
Need a real application that demonstrates both deployment and background processing.

### Decision
Build **MediaLab** — a Next.js image gallery app deployed via CloudDeploy Pro that uses the platform's async job API for image processing.

### Rationale
- **Dogfooding**: Platform deploys itself (MediaLab is a project on the platform)
- **End-to-end demo**: Upload image → job queued → Lambda processes → result stored → gallery updates
- **Showcases**: Blue-green deploy (update MediaLab), rollback, background jobs, preview environments
- **Resume-worthy**: Real application, not a todo list

### Consequences
- MediaLab repository separate from platform (deployed as a project)
- Uses platform SDK/client for job submission
- Demonstrates: image resize, thumbnail, WebP conversion, gallery display
- Deployed to same platform instance (or separate for isolation)

---

## ADR-015: One-Command Local Setup

**Date:** 2026-11-28  
**Status:** Accepted

### Context
Developer experience must be frictionless. "Clone and run" should be one command.

### Decision
Provide `Makefile` with `make up` (or `npm run dev:all`) that starts everything locally.

### Rationale
- **Prerequisites only**: Docker + Node.js (no cloud accounts needed)
- **Single command**: `make up` → starts Postgres, API, Web, Caddy
- **Health checks**: Waits for `/health/ready` before completing
- **Cleanup**: `make down` stops everything, `make clean` removes volumes

### Consequences
- `.env.example` with all configurable options documented
- `USE_SUPABASE=yes` for hosted database option
- Default ports: Web 3000, API 3001, Apps 8001-8050, Postgres 5433

---

## Decision Index

| ADR | Title | Status |
|-----|-------|--------|
| 001 | Monorepo with Turborepo + pnpm | Accepted |
| 002 | PostgreSQL for Platform State | Accepted |
| 003 | Docker Engine API for Container Management | Accepted |
| 004 | BuildKit for Image Builds | Accepted |
| 005 | Caddy for Reverse Proxy + Auto TLS | Accepted |
| 006 | GitHub Actions + OIDC for CI/CD | Accepted |
| 007 | Reconciliation Controller (No Queue) | Accepted |
| 008 | Blue-Green via Health-Gated Replacement | Accepted |
| 009 | Per-Project SQS + Lambda for Background Jobs | Accepted |
| 010 | At-Least-Once Delivery (Not Exactly-Once) | Accepted |
| 011 | No Docker Socket Exposure to User Apps | Accepted |
| 012 | Domain-Independent Local Development | Accepted |
| 013 | Structured JSON Logging with Correlation IDs | Accepted |
| 014 | MediaLab as Reference Application | Accepted |
| 015 | One-Command Local Setup | Accepted |

---

## Superseded Decisions

*None yet.*