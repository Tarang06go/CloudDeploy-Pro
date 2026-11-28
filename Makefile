# CloudDeploy Pro - One-command local development
# Usage: make up (starts everything), make down (stops), make clean (removes volumes)

.PHONY: up down build test typecheck lint format clean logs ps migrate shell help

# Default target
help:
	@echo "CloudDeploy Pro - Development Commands"
	@echo ""
	@echo "  make up          Start the platform (PostgreSQL, API, Web)"
	@echo "  make down        Stop the platform"
	@echo "  make build       Build all Docker images"
	@echo "  make test        Run all tests (requires TEST_DATABASE_URL)"
	@echo "  make typecheck   Type-check all packages"
	@echo "  make lint        Lint all packages"
	@echo "  make format      Format code with Prettier"
	@echo "  make clean       Stop and remove all containers, networks, volumes"
	@echo "  make logs        Follow API logs"
	@echo "  make ps          Show container status"
	@echo "  make migrate     Run database migrations"
	@echo "  make shell       Open shell in API container"
	@echo ""

# Start the platform
up: .env
	docker compose up -d --build --remove-orphans
	@echo "Waiting for API to be ready..."
	@until curl -sf http://localhost:3001/health/ready > /dev/null 2>&1; do sleep 2; done
	@echo ""
	@echo "Platform is running!"
	@echo "  Dashboard: http://localhost:3000"
	@echo "  API:       http://localhost:3001"
	@echo "  Apps:      http://localhost:8001-8050"

# Stop the platform
down:
	docker compose stop

# Build all images
build:
	docker compose build

# Run tests
test:
	@if [ -z "$$TEST_DATABASE_URL" ]; then \
		echo "Set TEST_DATABASE_URL to run tests (e.g., postgres://app:app@localhost:5434/clouddeploy_pro_test)"; \
		exit 1; \
	fi
	pnpm test

# Type-check
typecheck:
	pnpm run typecheck

# Lint
lint:
	pnpm run lint

# Format
format:
	pnpm run format

# Clean everything
clean:
	docker compose down -v
	docker volume rm -f $$(docker volume ls -q --filter label=clouddeploy-pro.project) 2>/dev/null || true
	docker network rm clouddeploy-pro-apps 2>/dev/null || true
	docker rmi -f $$(docker images -q --filter reference='localhost/clouddeploy-pro-*') 2>/dev/null || true

# Follow logs
logs:
	docker compose logs -f api

# Show container status
ps:
	docker compose ps

# Run migrations
migrate:
	docker compose run --rm migrate

# Shell in API container
shell:
	docker compose exec api sh

# Create .env from example if it doesn't exist
.env:
	@if [ ! -f .env ]; then cp .env.example .env; echo "Created .env from .env.example"; fi