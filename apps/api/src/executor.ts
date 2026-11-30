import { LocalBuilder, LocalRouter, LocalRuntime } from "@cloud-platform/drivers";
import {
  createLogger,
  createPool,
  databaseSettingsFrom,
  errorSummary,
  PostgresProjectRepository,
  retry,
} from "@cloud-platform/platform";
import { dispatchPush } from "./github.js";
import { projectToken } from "./jobs.js";
import { hostname } from "node:os";
import { serveLogs } from "./executor-rpc.js";
import { loadConfig } from "./config.js";
import { DeploymentController } from "./controller.js";


const config = loadConfig();
const logger = createLogger("api", config.LOG_LEVEL);

const pool = createPool(databaseSettingsFrom(config));
const repository = new PostgresProjectRepository(pool);

const runtime = new LocalRuntime({
  socketPath: config.DOCKER_SOCKET,
  networkPeers: [hostname(), process.env.GATEWAY_CONTAINER || "clouddeploy-pro-gateway"],
  memoryMb: config.APP_MEMORY_MB,
  cpus: config.APP_CPUS,
});
const builder = new LocalBuilder({
  isolatedSocket: process.env.KAVYR_BUILD_SOCKET || undefined,
  socketPath: config.DOCKER_SOCKET,
  workDir: config.BUILD_WORK_DIR,
  trustedRepositories: (process.env.TRUSTED_REPOSITORIES ?? "").split(",").map(x => x.trim()).filter(Boolean),
});
const router = new LocalRouter({
  publicHost: config.APP_PUBLIC_HOST,
  probeVia: config.APP_PROBE_VIA,
  probeHost: config.APP_PROBE_HOST,
  appDomain: config.APP_DOMAIN || undefined,
});

const signingKey = (await pool.query("SELECT value FROM platform_secrets WHERE name='job-signing'")).rows[0].value;
const controller = new DeploymentController(repository, builder, runtime, router, logger, {
  maxBuilds: process.env.KAVYR_BUILD_SOCKET ? 1 : undefined,
  projectEnv: projectId => ({CLOUDDEPLOY_PROJECT_ID:projectId,CLOUDDEPLOY_JOB_TOKEN:projectToken(signingKey,projectId),CLOUDDEPLOY_API:"http://jobs-api:8090"}),
  intervalMs: config.CONTROLLER_INTERVAL_MS,
  buildTimeoutMs: config.BUILD_TIMEOUT_SECONDS * 1000,
  healthTimeoutMs: config.DEPLOY_HEALTH_TIMEOUT_SECONDS * 1000,
  deployTimeoutMs: config.DEPLOY_TIMEOUT_SECONDS * 1000,
  idleTimeoutMs: config.AUTO_STOP_IDLE_MINUTES * 60_000,
});
controller.start();
let dispatching = false;
const inbox = setInterval(async () => {
  if (dispatching) return;
  dispatching=true;
  try { await dispatchPush(pool); } catch (err) { logger.warn({err:errorSummary(err)},"push dispatch will retry"); } finally {dispatching=false;}
}, 2000);

const server = await serveLogs(runtime);
let shuttingDown = false;
async function shutdown(signal: string) {
  if (shuttingDown) return;
  shuttingDown = true;
  logger.info({ signal }, "shutting down");
  clearInterval(inbox);
  server.close();
  // Let the current controller step finish; the next start resumes from the database.
  await controller.stop();
  await pool.end().catch(() => {});
}
process.on("SIGTERM", () => void shutdown("SIGTERM"));
process.on("SIGINT", () => void shutdown("SIGINT"));
