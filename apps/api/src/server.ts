import { LocalRouter } from "@cloud-platform/drivers";
import {
  createLogger,
  createPool,
  databaseSettingsFrom,
  errorSummary,
  PostgresProjectRepository,
  retry,
} from "@cloud-platform/platform";
import { jobRoutes, projectToken } from "./jobs.js";
import { githubPushes } from "./github.js";
import { createApp } from "./app.js";
import { loadConfig } from "./config.js";
import { executorLogs, executorPing, executorUsage } from "./executor-rpc.js";
import { appName } from "@cloud-platform/drivers";
import { ProjectsService } from "./projects-service.js";

const config = loadConfig();
const logger = createLogger("api", config.LOG_LEVEL);

const pool = createPool(databaseSettingsFrom(config));
const repository = new PostgresProjectRepository(pool);

const router = new LocalRouter({
  publicHost: config.APP_PUBLIC_HOST,
  probeVia: config.APP_PROBE_VIA,
  probeHost: config.APP_PROBE_HOST,
  appDomain: config.APP_DOMAIN || undefined,
});

const readinessChecks = {
  database: () => repository.ping(),
  containerEngine: executorPing,
};

// Dependencies may still be starting (especially under Docker Compose).
await retry(() => repository.ping(), {
  attempts: 30,
  onRetry: (error, attempt, delayMs) =>
    logger.warn({ attempt, delayMs, err: errorSummary(error) }, "dependencies not ready, retrying"),
});


const signingKey = (await pool.query("SELECT value FROM platform_secrets WHERE name='job-signing'")).rows[0].value;
const app = createApp({
  usage:async id=>{const live=(await repository.get(id))?.live;return live?executorUsage(id,live.compose?undefined:live.id):null;},
  jobs: process.env.JOBS_TABLE ? guard => jobRoutes(repository, signingKey, guard) : undefined,
  projects: new ProjectsService(
    repository,
    router,
    { logs: executorLogs },
    { portRange: config.APP_PORT_RANGE, maxProjects: config.MAX_PROJECTS },
    logger,
    id=>({CLOUDDEPLOY_JOB_TOKEN:projectToken(signingKey,id)}),
  ),
  logger,
  allowedOrigins: config.WEB_ORIGIN,
  readinessChecks,
  webhook: githubPushes(pool,process.env.GITHUB_WEBHOOK_SECRET ?? ""),
  resolvePort: async (port) => {
    const result = await pool.query("SELECT p.id, d.id AS release, d.container_port, d.compose IS NOT NULL AS compose, d.config_snapshot IS NULL AS legacy FROM projects p JOIN deployments d ON d.project_id=p.id AND d.status='live' WHERE p.assigned_port=$1 AND p.deleted_at IS NULL AND p.desired_state='running'", [port]);
    const row = result.rows[0];
    return row ? {host: appName(row.id, row.compose || row.legacy ? undefined : row.release), port: row.container_port} : null;
  },
  routing: config.APP_DOMAIN ? { repository, domain: config.APP_DOMAIN } : undefined,
  auth: {
    password: config.ADMIN_PASSWORD,
    secret: config.SESSION_SECRET,
    secureCookie: config.SECURE_COOKIES,
  },
});



const server = app.listen(config.API_PORT, "0.0.0.0", () => {
  logger.info({ port: config.API_PORT, driver: config.PLATFORM_DRIVER }, "API listening");
});

let shuttingDown = false;
async function shutdown(signal: string) {
  if (shuttingDown) return;
  shuttingDown = true;
  logger.info({ signal }, "shutting down");
  server.close();
  // Let the current controller step finish; the next start resumes from the database.

  await pool.end().catch(() => {});
}
process.on("SIGTERM", () => void shutdown("SIGTERM"));
process.on("SIGINT", () => void shutdown("SIGINT"));
