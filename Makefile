.PHONY: up down test typecheck build
up:
	bash scripts/up.sh
down:
	docker compose -f docker-compose.yaml -f compose.local.yaml down
test:
	pnpm test
typecheck:
	pnpm typecheck
build:
	pnpm build
