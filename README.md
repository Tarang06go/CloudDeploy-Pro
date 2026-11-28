# CloudDeploy Pro

<div align="center">
  <img src="docs/logo.png" alt="CloudDeploy Pro Logo" width="200" />
  <p><strong>Cloud-Native Developer Infrastructure Platform</strong></p>
  <p>A self-hosted platform combining application hosting, blue-green releases, and distributed background computing.</p>
</div>

---

## Features

### 🚀 Application Deployment
- **Git-driven deployments**: Paste a GitHub URL → get a live URL
- **Auto Dockerfile discovery**: Finds `Dockerfile` at root or up to 3 levels deep
- **Port detection**: Reads `EXPOSE` from Dockerfile automatically
- **BuildKit builds**: Modern Dockerfile features (`--mount=type=cache`, multi-platform)
- **Docker Compose support**: Multi-service apps with private networks
- **Blue-green releases**: Zero-downtime deployments with health-gated rollout
- **Instant rollback**: Reuse previous image in seconds
- **Preview environments**: Auto-deploy PRs with automatic cleanup
- **Self-healing**: Auto-restart crashed apps, auto-stop idle apps

### ⚡ Background Computing
- **Project-scoped job API**: Offload async work from deployed apps
- **Serverless processing**: SQS + Lambda (ARM64 Graviton) + DynamoDB
- **Built-in handlers**: Image resize, compress, thumbnail, format convert
- **Extensible architecture**: Register custom job handlers
- **At-least-once delivery**: Correctly handled with idempotency keys
- **Per-project quotas**: Concurrency, storage, duration limits

### 🎛️ Developer Experience
- **Real-time dashboard**: Live build logs, runtime logs, metrics
- **Visual deployment history**: Timeline with status, commit, image
- **Encrypted secrets**: SSM Parameter Store integration
- **Resource monitoring**: CPU, memory, latency, error rates
- **One-command local dev**: `make up` starts everything

### ☁️ Cloud Infrastructure
- **AWS free-tier friendly**: Single t3.micro EC2 instance
- **GitHub Actions CI/CD**: OIDC authentication, no stored keys
- **Automatic HTTPS**: Caddy with on-demand Let's Encrypt certificates
- **Domain-independent**: Works locally without DNS, scales to custom domains
- **Security hardened**: Least-privilege IAM, network isolation, no Docker socket exposure

---

## Quick Start

### Prerequisites
- Docker Engine 24+ with Compose and Buildx plugins
- Node.js 22+ (for local development without Docker)
- pnpm 9+

### Local Development

```bash
# Clone the repository
git clone https://github.com/your-org/clouddeploy-pro.git
cd clouddeploy-pro

# One-command start
make up

# Or manually:
# cp .env.example .env
# docker compose up -d --build
```

Visit **http://localhost:3000** — paste a GitHub repository URL and click **Deploy**.

### Try These Repositories

| Repository | Description |
|------------|-------------|
| `https://github.com/traefik/whoami` | Go app, port 80 from `EXPOSE` |
| `https://github.com/docker/welcome-to-docker` | React app, port 3000 |
| `https://github.com/dockersamples/example-voting-app` | Compose app (specify service `vote`) |
| `https://github.com/your-org/your-app` | Your own app! |

---

## Architecture

```
┌─────────────────────────────────────────────────────────────────┐
│                      CloudDeploy Pro Platform                   │
├─────────────────────────────────────────────────────────────────┤
│  ┌─────────────┐  ┌─────────────┐  ┌─────────────┐  ┌────────┐  │
│  │   Web UI    │  │   API       │  │ Controller  │  │Builder │  │
│  │  (Next.js)  │◄─│  (Express)  │◄─│  (Reconcil- │◄─│(BuildKit)│ │
│  └─────────────┘  └─────────────┘  │  iation)    │  └────────┘  │
│        ▲              │            └─────────────┘       │        │
│        │              ▼                   │               ▼        │
│  ┌─────────────┐  ┌─────────────┐  ┌─────────────┐  ┌────────┐  │
│  │   Auth      │  │  PostgreSQL │  │  Runtime    │  │ Router │  │
│  │  (Sessions) │  │  (State)    │  │  (Docker)   │  │ (Caddy)│  │
│  └─────────────┘  └─────────────┘  └─────────────┘  └────────┘  │
│                                              │              ▲      │
│                                              ▼              │      │
│                                     ┌──────────────────────┘      │
│                                     │   App Containers            │
│                                     │   (user workloads)          │
│                                     └─────────────────────────────┘
│                                                                   │
│  ┌────────────────────────────────────────────────────────────┐  │
│  │              Background Processing Subsystem                │  │
│  │  ┌──────┐  ┌──────┐  ┌──────┐  ┌──────────┐  ┌──────────┐  │  │
│  │  │ S3   │◄─│ SQS  │◄─│Lambda│──►│ DynamoDB │  │CloudWatch│  │  │
│  │  │(I/O) │  │Queue │  │Workers│  │(Metadata)│  │(Metrics) │  │  │
│  │  └──────┘  └──────┘  └──────┘  └──────────┘  └──────────┘  │  │
│  └────────────────────────────────────────────────────────────┘  │
└─────────────────────────────────────────────────────────────────┘
```

### Core Components

| Package | Description |
|---------|-------------|
| `@cloud-platform/contracts` | Shared Zod schemas, types, validation |
| `@cloud-platform/platform` | PostgreSQL, migrations, repository, logging |
| `@cloud-platform/drivers` | Runtime/Router/Builder interfaces + local Docker impl |
| `@cloud-platform/api` | Express API, controller, webhook handling |
| `@cloud-platform/web` | Next.js dashboard with Tailwind CSS |
| `@cloud-platform/sdk` | TypeScript client for background jobs |

---

## Deployment

### AWS (Free Tier)

```bash
# 1. Create admin password (never stored in repo)
read -rs PW && aws ssm put-parameter --name /clouddeploy-pro/admin-password \
  --type SecureString --overwrite --value "$PW"; unset PW

# 2. Create GitHub Actions OIDC role (one-time)
aws cloudformation deploy --stack-name clouddeploy-pro-ci \
  --template-file deploy/aws/github-deploy.yaml --capabilities CAPABILITY_NAMED_IAM \
  --parameter-overrides GitHubOrg=your-org GitHubRepo=clouddeploy-pro

# 3. Deploy platform stack
aws cloudformation deploy --stack-name clouddeploy-pro \
  --template-file deploy/aws/platform.yaml --capabilities CAPABILITY_IAM \
  --parameter-overrides Domain=deploy.example.com

# 4. Point DNS A records to the ElasticIp output:
#    deploy.example.com
#    *.deploy.example.com
```

The platform will be available at `https://deploy.example.com`. Apps get `https://<project>.deploy.example.com`.

### Local with Temporary HTTPS (Demo)

```bash
# Using Cloudflare Tunnel
cloudflared tunnel --url http://localhost:3000

# Or ngrok
ngrok http 3000
```

---

## Background Jobs API

Deployed applications can offload work using the platform SDK:

```typescript
import { createClient } from '@cloud-platform/sdk';

const client = createClient('https://your-platform.com', 'project-id');

// Submit a job (returns immediately with upload URL)
const { jobId, uploadUrl, uploadFields } = await client.submitJob({
  idempotencyKey: crypto.randomUUID(),
  handler: 'image_resize',
  params: { width: 800, height: 600 },
  input: { key: 'uploads/photo.jpg', filename: 'photo.jpg', contentType: 'image/jpeg', size: 1024*1024 },
});

// Upload file to presigned URL
await fetch(uploadUrl, { method: 'POST', body: formData });

// Wait for completion
const job = await client.waitForJob(jobId);
console.log(job.output.downloadUrl); // Result ready!
```

### Built-in Handlers

| Handler | Description | Parameters |
|---------|-------------|------------|
| `image_resize` | Resize image | `width`, `height`, `fit` |
| `image_compress` | Compress image | `quality` (1-100), `format` |
| `thumbnail` | Generate thumbnail | `width`, `height` |
| `format_convert` | Convert format | `format` (webp, avif, jpeg, png) |

---

## Project Structure

```
clouddeploy-pro/
├── apps/
│   ├── api/           # Express API + deployment controller
│   └── web/           # Next.js dashboard
├── packages/
│   ├── contracts/     # Shared Zod schemas & types
│   ├── platform/      # PostgreSQL, migrations, repository
│   ├── drivers/       # Runtime/Router/Builder (local Docker)
│   └── sdk/           # TypeScript client for jobs
├── deploy/
│   └── aws/           # CloudFormation, Caddy, start scripts
├── docs/              # Documentation, diagrams, RESUME.md
├── docker-compose.yaml
├── Dockerfile
├── Makefile
├── turbo.json         # Turborepo config
└── pnpm-workspace.yaml
```

---

## Testing

```bash
# Unit & integration tests (requires PostgreSQL)
TEST_DATABASE_URL=postgres://app:app@localhost:5434/clouddeploy_pro_test pnpm test

# Type-check all packages
pnpm run typecheck

# Lint
pnpm run lint

# Format
pnpm run format
```

### Benchmarks

Run the benchmark suite:

```bash
# Deployment under load
pnpm run benchmark:deployment-load

# Blue-green zero-downtime verification
pnpm run benchmark:blue-green

# Background job throughput
pnpm run benchmark:jobs
```

Results are saved to `benchmarks/results/` with methodology and environment details.

---

## Security

- **No Docker socket exposure** to user apps
- **Least-privilege IAM** roles per component
- **Network isolation**: Apps on private networks, no host access
- **Encrypted secrets**: SSM Parameter Store + envelope encryption
- **Log redaction**: Automatic PII/secret filtering
- **Rate limiting**: API and webhook endpoints
- **Audit logging**: All mutating operations tracked

See [SECURITY.md](docs/SECURITY.md) for the full threat model.

---

## Documentation

- [Architecture Deep Dive](docs/ARCHITECTURE.md)
- [API Reference](docs/API.md)
- [Background Jobs Guide](docs/JOBS.md)
- [AWS Deployment Guide](docs/AWS_DEPLOYMENT.md)
- [Security Threat Model](docs/SECURITY.md)
- [Operational Runbooks](docs/RUNBOOKS.md)
- [Technical Decisions](DECISIONS.md)
- [Progress Log](PROGRESS.md)
- [Resume Evidence](docs/RESUME.md)

---

## Contributing

1. Fork the repository
2. Create a feature branch
3. Make your changes
4. Run `pnpm run typecheck && pnpm test`
5. Submit a PR

---

## License

MIT License — see [LICENSE](LICENSE) for details.

---

## Acknowledgments

Built with:
- [Next.js](https://nextjs.org/) · [Express](https://expressjs.com/) · [PostgreSQL](https://postgresql.org/)
- [Docker](https://docker.com/) · [BuildKit](https://github.com/moby/buildkit) · [Caddy](https://caddyserver.com/)
- [AWS](https://aws.amazon.com/) · [GitHub Actions](https://github.com/features/actions)
- [Turborepo](https://turbo.build/) · [pnpm](https://pnpm.io/) · [TypeScript](https://typescriptlang.org/)
- [Zod](https://zod.dev/) · [Tailwind CSS](https://tailwindcss.com/) · [Vitest](https://vitest.dev/)