# CloudDeploy Pro

A trusted-operator deployment platform for Docker applications. PostgreSQL stores the desired state, a reconciler drives the Docker Engine, and a Next.js dashboard exposes project controls and logs. See [verification results](PROGRESS.md) and [provenance](docs/PROVENANCE.md).

## Local setup

With Docker Engine 25+, Compose v2 and Buildx installed, run `docker compose up --build -d`. Open http://localhost:3000. The local dashboard and API bind to loopback. Use only trusted images and repositories. Run `docker compose down` to stop the platform and retain the database.

For development use Node 22+ and pnpm 9.15.9. Run `pnpm install --frozen-lockfile`, `pnpm typecheck`, `pnpm test` and `pnpm build`. Database integration tests require TEST_DATABASE_URL pointing to a disposable database.
