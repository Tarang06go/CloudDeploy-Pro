# Implemented design decisions

- PostgreSQL stores the desired application configuration, release snapshots and live-release pointer. One executor reconciles that state with one Docker engine.
- Stateless releases use separate containers and readiness-gated traffic switching. Compose projects retain replacement semantics and project-scoped volumes.
- The API reads logs and measurements through a narrow Unix socket. Docker control stays in the executor.
- Thumbnail workers share a queue and Lambda function. Project-scoped keys and credentials isolate logical jobs. Conditional DynamoDB writes, bounded leases and deterministic S3 output names handle repeated deliveries.
- One EC2 host, PostgreSQL on its encrypted disk, and optional Caddy keep the demonstration small. Local processing uses Moto. The hosted jobs stack requires a separate deployment.

[Architecture and verification](README.md) · [Cloud deployment](docs/AWS.md)
