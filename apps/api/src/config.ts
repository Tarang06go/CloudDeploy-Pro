import { getConfig } from "@cloud-platform/platform";

export const config = getConfig();

export const {
  NODE_ENV,
  LOG_LEVEL,
  API_PORT,
  WEB_ORIGIN,
  PLATFORM_DRIVER,
  DOCKER_SOCKET,
  APP_NETWORK,
  APP_PORT_RANGE,
  APP_PUBLIC_HOST,
  APP_DOMAIN,
  APP_PROBE_VIA,
  APP_PROBE_HOST,
  APP_MEMORY_MB,
  APP_CPUS,
  MAX_PROJECTS,
  DEPLOY_HEALTH_TIMEOUT_SECONDS,
  BUILD_TIMEOUT_SECONDS,
  AUTO_STOP_IDLE_MINUTES,
  ADMIN_PASSWORD,
  SESSION_SECRET,
  SECURE_COOKIES,
} = config;

export function parsePortRange(range: string): { min: number; max: number } {
  const [min, max] = range.split("-").map(Number);
  if (!Number.isInteger(min) || !Number.isInteger(max) || min >= max) {
    throw new Error(`Invalid APP_PORT_RANGE: ${range}`);
  }
  return { min, max };
}

export const portRange = parsePortRange(APP_PORT_RANGE);

export const controllerOptions = {
  intervalMs: 2_000,
  buildTimeoutMs: BUILD_TIMEOUT_SECONDS * 1_000,
  healthTimeoutMs: DEPLOY_HEALTH_TIMEOUT_SECONDS * 1_000,
  deployTimeoutMs: Math.max(BUILD_TIMEOUT_SECONDS, DEPLOY_HEALTH_TIMEOUT_SECONDS) * 1_000 + 60_000,
  logFlushMs: 1_000,
  idleTimeoutMs: AUTO_STOP_IDLE_MINUTES * 60_000,
  activityIntervalMs: 60_000,
  restartBackoffMs: 30_000,
};

export const runtimeOptions = {
  socketPath: DOCKER_SOCKET,
  network: APP_NETWORK,
  memoryMb: APP_MEMORY_MB,
  cpus: APP_CPUS,
};

export const routerOptions = {
  publicHost: APP_PUBLIC_HOST,
  probeVia: APP_PROBE_VIA,
  probeHost: APP_PROBE_HOST,
  probeTimeoutMs: 3_000,
  appDomain: APP_DOMAIN,
};

export const builderOptions = {
  socketPath: DOCKER_SOCKET,
  workDir: "/tmp/cloud-platform-builds",
  cloneTimeoutMs: 120_000,
  maxContextBytes: 500 * 1024 * 1024,
  maxComposeServices: 5,
};