# CloudDeploy Pro — Project Plan

**Version:** 1.0  
**Created:** 2026-11-28  
**Status:** Active Development

---

## Vision

Build a self-hosted developer cloud platform combining:
1. **Application Hosting** — Git-driven deployments with blue-green releases, preview environments, and self-healing
2. **Distributed Background Computing** — Project-scoped async job API (S3 + SQS + Lambda + DynamoDB) for offloading computational workloads
3. **Integrated Developer Experience** — Premium dashboard with live logs, metrics, rollback, and configuration

---

## Architecture Overview

```
┌─────────────────────────────────────────────────────────────────────┐
│                        CloudDeploy Pro Platform                     │
├─────────────────────────────────────────────────────────────────────┤
│  ┌─────────────┐  ┌─────────────┐  ┌─────────────┐  ┌───────────┐  │
│  │   Web UI    │  │   API       │  │ Controller  │  │  Builder  │  │
│  │  (Next.js)  │◄─│  (Express)  │◄─│  (Reconcil- │◄─│ (BuildKit)│  │
│  └─────────────┘  └─────────────┘  │  iation)    │  └───────────┘  │
│        ▲              │            └─────────────┘        │         │
│        │              ▼                   │               ▼         │
│  ┌─────────────┐  ┌─────────────┐  ┌─────────────┐  ┌───────────┐  │
│  │   Auth      │  │  PostgreSQL │  │  Runtime    │  │  Router   │  │
│  │  (Sessions) │  │  (State)    │  │  (Docker)   │  │  (Caddy)  │  │
│  └─────────────┘  └─────────────┘  └─────────────┘  └───────────┘  │
│                                              │               ▲       │
│                                              ▼               │       │
│                                     ┌───────────────────────┘       │
│                                     │   App Containers              │
│                                     │   (user workloads)            │
│                                     └───────────────────────────────┘
│                                                                     │
│  ┌─────────────────────────────────────────────────────────────┐   │
│  │              Background Processing Subsystem                 │   │
│  │  ┌──────┐  ┌──────┐  ┌──────┐  ┌──────────┐  ┌──────────┐  │   │
│  │  │ S3   │◄─│ SQS  │◄─│Lambda│──►│ DynamoDB │  │CloudWatch│  │   │
│  │  │(I/O) │  │Queue │  │Workers│  │(Metadata)│  │(Metrics) │  │   │
│  │  └──────┘  └──────┘  └──────┘  └──────────┘  └──────────┘  │   │
│  └─────────────────────────────────────────────────────────────┘   │
└─────────────────────────────────────────────────────────────────────┘
```

---

## Milestones

### M1: Repository Audit & Independent Workspace (Week 1) ✅
- [x] Create CloudDeploy-Pro folder on Desktop
- [x] Clone and audit `baltej223/cloud_native_deployment`
- [x] Document current architecture, components, and gaps
- [x] Create PLAN.md, PROGRESS.md, DECISIONS.md
- [ ] Initialize new GitHub repository under authenticated account
- [ ] Remove inherited AWS identifiers, domains, credentials
- [ ] Disable inherited production deployment workflows

### M2: Core Deployment Platform (Weeks 2-4)
**M2.1: Local Development Foundation**
- [ ] Monorepo structure with Turborepo
- [ ] Shared contracts package (Zod schemas, types)
- [ ] Platform package (PostgreSQL, migrations, repository, logging)
- [ ] Drivers package (Runtime, Router, Builder interfaces + local Docker impl)
- [ ] API package (Express, controller, routes, auth)
- [ ] Web package (Next.js dashboard with Tailwind)

**M2.2: Git-Driven Deployments**
- [ ] GitHub webhook handler with signature verification
- [ ] Durable deduplication (idempotency keys)
- [ ] Exact-commit deployment (SHA tracking)
- [ ] Automatic Dockerfile discovery (root → 3 levels deep)
- [ ] Port detection from `EXPOSE`
- [ ] BuildKit-based builds with caching
- [ ] Bounded concurrency (semaphore)
- [ ] Cancellation support (AbortSignal)
- [ ] Restart recovery (controller resumes from DB state)

**M2.3: Blue-Green Releases**
- [ ] Health-gated deployments
- [ ] Previous version stays live until candidate passes
- [ ] Fast rollback (reuse earlier image)
- [ ] Failed candidate cleanup
- [ ] Crash-safe release promotion (advisory lock + transactions)

**M2.4: Compose Support**
- [ ] Multi-service compose parsing
- [ ] Private project networks
- [ ] Named volume persistence across redeploys
- [ ] Repository folder mounts → baked into images
- [ ] Host path / privileged / host network rejection
- [ ] Service selection for public URL

### M3: Background Processing Subsystem (Weeks 5-7)
**M3.1: Core Infrastructure**
- [ ] S3 bucket per project (input/output, presigned URLs)
- [ ] SQS queue + DLQ per project
- [ ] Lambda workers with ARM64 Graviton
- [ ] DynamoDB table (job metadata, conditional state transitions)
- [ ] CloudWatch metrics and logs
- [ ] IAM least-privilege roles

**M3.2: Job API**
- [ ] `POST /projects/:id/jobs` — submit job with input presigned URL
- [ ] `GET /projects/:id/jobs/:jobId` — status + result
- [ ] `GET /projects/:id/jobs` — list with filters
- [ ] Idempotency keys (client-generated)
- [ ] Per-project quotas (concurrent jobs, storage, duration)

**M3.3: Built-in Workloads**
- [ ] Image resize (sharp, multiple dimensions)
- [ ] Image compression (quality, format)
- [ ] Thumbnail generation
- [ ] Format conversion (WebP, AVIF, JPEG, PNG)
- [ ] Extensible handler architecture (register custom handlers)

**M3.4: Reliability**
- [ ] At-least-once delivery (correctly handled)
- [ ] Duplicate message detection (DynamoDB conditional writes)
- [ ] Bounded retries with exponential backoff
- [ ] Worker failure recovery (visibility timeout)
- [ ] Partial batch failure handling
- [ ] Dead-letter queue processing

### M4: Integrated Developer Experience (Weeks 8-10)
**M4.1: Dashboard Features**
- [ ] Projects, deployments, release history
- [ ] Live build logs (WebSocket / SSE)
- [ ] Live runtime logs (tail -f)
- [ ] Background jobs, queue stats, processing results
- [ ] CPU, memory, latency, error rates
- [ ] Infrastructure health
- [ ] Rollback, previews, configuration, encrypted secrets

**M4.2: MediaLab Reference Application**
- [ ] Next.js app deployed through CloudDeploy Pro
- [ ] Consumes async processing API
- [ ] Image upload → background processing → gallery display
- [ ] Demonstrates both subsystems end-to-end

**M4.3: Preview Environments**
- [ ] PR preview deployments (auto on PR open/update)
- [ ] Automatic expiration (configurable TTL)
- [ ] Cleanup on PR merge/close
- [ ] Unique subdomain per preview

### M5: Cloud Infrastructure & Security (Weeks 11-13)
**M5.1: AWS Deployment**
- [ ] CloudFormation / CDK stack
- [ ] EC2 (platform) + EBS
- [ ] S3, SQS, Lambda, DynamoDB, IAM, SSM, CloudWatch
- [ ] GitHub Actions CI/CD with OIDC
- [ ] Domain-independent local operation
- [ ] Temporary HTTPS demo endpoint (ngrok/Cloudflare Tunnel)
- [ ] Configurable wildcard DNS + automatic TLS

**M5.2: Security Hardening**
- [ ] Least-privilege IAM (per-project scopes)
- [ ] Network isolation (VPC, security groups)
- [ ] Restricted container permissions (no Docker socket exposure)
- [ ] Cloud metadata access blocked for user apps
- [ ] Encrypted secrets (SSM Parameter Store + envelope encryption)
- [ ] Log redaction (PII, secrets)
- [ ] Rate limiting (API, webhooks)
- [ ] Audit logging (all mutating operations)
- [ ] Authorized users + trusted repositories only

### M6: Testing & Engineering Evidence (Weeks 14-16)
**M6.1: Test Suite**
- [ ] Unit tests (contracts, state machine, parsing)
- [ ] Integration tests (API, controller with fake drivers)
- [ ] Real Docker tests (build, deploy, compose)
- [ ] End-to-end tests (full deployment flow)

**M6.2: Benchmarks & Failure Injection**
- [ ] Deployment under continuous HTTP traffic
- [ ] Failed releases without interrupting healthy version
- [ ] Rollback and controller restart recovery
- [ ] Duplicate GitHub events and SQS messages
- [ ] Parallel job processing, throughput, latency
- [ ] Worker failures, retries, DLQ handling
- [ ] Build cache effectiveness
- [ ] Unauthorized cross-project access attempts
- [ ] Resource cleanup verification

**M6.3: Documentation**
- [ ] Actual measurements, methodology, environment, limitations
- [ ] No fabricated benchmarks or claims

### M7: Final Deliverables (Week 17)
- [ ] Complete runnable platform + MediaLab
- [ ] One-command local setup (`make up` or similar)
- [ ] Independent GitHub repository + AWS deployment
- [ ] Automated CI/CD, infrastructure templates, tests
- [ ] Professional README with screenshots, architecture diagrams
- [ ] Benchmark results + reproducible scripts
- [ ] Security threat model
- [ ] Technical decisions (DECISIONS.md)
- [ ] Operational runbooks
- [ ] `docs/RESUME.md` with evidence-backed bullets
- [ ] Final demonstration script

---

## Priority Order

1. **Repository audit, independent workspace, security foundation** (M1)
2. **Git-driven deployments and reliable blue-green releases** (M2)
3. **Integrated AWS background processing and MediaLab** (M3 + M4.2)
4. **Cloud deployment, observability, failure-recovery benchmarks** (M5 + M6)
5. **Preview environments, resource optimization, UI polish** (M4.3 + M7)

---

## Technical Decisions (Tracked in DECISIONS.md)

| Area | Decision | Rationale |
|------|----------|-----------|
| Monorepo | Turborepo + pnpm workspaces | Fast builds, shared config, independent versioning |
| Database | PostgreSQL (local + RDS/Supabase) | ACID, advisory locks, JSONB, mature |
| Container Runtime | Docker Engine API (local), ECS Fargate (AWS) | BuildKit support, no CLI dependency |
| Build System | BuildKit (`docker buildx build`) | Modern Dockerfile features, cache mounts |
| Routing | Caddy (local + AWS) | Automatic HTTPS, on-demand TLS |
| CI/CD | GitHub Actions + OIDC | No stored keys, native AWS integration |
| Background Queue | SQS + Lambda | Serverless, auto-scaling, pay-per-use |
| Job Metadata | DynamoDB | Single-digit ms latency, conditional writes |
| Object Storage | S3 | Durable, presigned URLs, lifecycle policies |
| Observability | CloudWatch + structured JSON logs | Native AWS, correlated logs/metrics |

---

## Risk Mitigation

| Risk | Impact | Mitigation |
|------|--------|------------|
| Docker socket exposure | High | Never expose in production; rootless mode; Podman alternative |
| Build cache poisoning | Medium | Per-project build isolation; no shared cache across users |
| Untrusted code execution | High | Resource limits, no AWS creds, network isolation, seccomp |
| Cost overruns | Medium | Idle auto-stop, project limits, build timeouts, billing alerts |
| Data loss on rollback | Low | Named volumes persist; DB migrations are forward-only |
| Domain / TLS issues | Medium | Domain-independent local dev; Cloudflare Tunnel for demo |

---

## Success Criteria

- [ ] Deploy a real application from GitHub to live URL in < 3 minutes
- [ ] Blue-green release with zero downtime (verified under load)
- [ ] Rollback completes in < 30 seconds
- [ ] Background job submitted → processed → result retrieved in < 10 seconds (p95)
- [ ] Platform runs locally with one command
- [ ] Platform deploys to AWS with one CloudFormation command
- [ ] All tests pass in CI (unit, integration, e2e)
- [ ] Benchmarks documented with reproducible scripts
- [ ] Security review passes (no critical findings)
- [ ] MediaLab demonstrates full platform capabilities end-to-end

---

## Next Actions

1. Initialize new GitHub repository `clouddeploy-pro`
2. Set up monorepo structure with Turborepo
3. Copy and refactor working components from audit
4. Implement PostgreSQL migrations and repository layer
5. Build local Docker driver (Runtime, Router, Builder)
6. Implement deployment controller with reconciliation loop
7. Build Express API with webhook handling
8. Create Next.js dashboard