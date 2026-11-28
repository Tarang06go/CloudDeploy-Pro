FROM node:22-bookworm-slim AS base
WORKDIR /app
ENV NEXT_TELEMETRY_DISABLED=1
FROM base AS engine-tools
RUN apt-get update && apt-get install -y --no-install-recommends git ca-certificates && rm -rf /var/lib/apt/lists/*
COPY --from=docker:28.4.0-cli /usr/local/bin/docker /usr/local/bin/docker
COPY --from=docker:28.4.0-cli /usr/local/libexec/docker/cli-plugins/docker-buildx /usr/local/libexec/docker/cli-plugins/docker-buildx
FROM base AS deps
RUN npm install --global pnpm@9.15.9
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml .npmrc ./
COPY packages/contracts/package.json packages/contracts/
COPY packages/platform/package.json packages/platform/
COPY packages/drivers/package.json packages/drivers/
COPY packages/jobs/package.json packages/jobs/
COPY packages/sdk/package.json packages/sdk/
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/
RUN pnpm install --frozen-lockfile
FROM deps AS build
COPY tsconfig.base.json ./
COPY packages packages
COPY apps apps
ARG NEXT_PUBLIC_API_BASE_URL=http://localhost:3001
ENV NEXT_PUBLIC_API_BASE_URL=$NEXT_PUBLIC_API_BASE_URL
RUN pnpm run build
FROM build AS production
RUN CI=true pnpm install --offline --prod --frozen-lockfile
FROM engine-tools AS runtime
ENV NODE_ENV=production
COPY --from=production /app/node_modules ./node_modules
COPY --from=production /app/packages ./packages
COPY --from=production /app/apps ./apps
USER node
FROM runtime AS migrate
CMD ["node","packages/platform/dist/migrate-cli.js"]
FROM runtime AS api
EXPOSE 3001
CMD ["node","apps/api/dist/server.js"]
FROM runtime AS web
WORKDIR /app/apps/web
EXPOSE 3000
CMD ["node","/app/node_modules/next/dist/bin/next","start","--port","3000"]

FROM public.ecr.aws/lambda/nodejs:22 AS job-lambda
COPY --from=production /app/node_modules ${LAMBDA_TASK_ROOT}/node_modules
COPY --from=production /app/packages ${LAMBDA_TASK_ROOT}/packages
CMD ["packages/jobs/dist/handler.handler"]

FROM base AS medialab
COPY apps/medialab /app/medialab
COPY --from=build /app/packages/sdk/dist/index.js /app/medialab/public/sdk.js
USER node
EXPOSE 8080
CMD ["node","/app/medialab/server.mjs"]
