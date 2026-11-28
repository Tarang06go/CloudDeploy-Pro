import { z } from "zod";

const envSchema = z.object({
  NODE_ENV: z.enum(["development", "production", "test"]).default("development"),
  LOG_LEVEL: z.enum(["fatal", "error", "warn", "info", "debug", "trace"]).default("info"),

  // Database
  DATABASE_URL: z.string().url().default("postgres://app:app@localhost:5432/cloud_platform"),
  DATABASE_PASSWORD: z.string().optional(),
  DATABASE_SSL: z.enum(["disable", "require", "allow"]).default("disable"),
  DATABASE_SSL_CA_FILE: z.string().optional(),
  DATABASE_POOL_MAX: z.coerce.number().int().positive().default(10),
  USE_SUPABASE: z.string().optional(),

  // API
  API_PORT: z.coerce.number().int().positive().default(3001),
  WEB_ORIGIN: z.string().url().default("http://localhost:3000"),

  // Platform driver
  PLATFORM_DRIVER: z.enum(["local", "aws"]).default("local"),

  // Local driver
  DOCKER_SOCKET: z.string().default("/var/run/docker.sock"),
  APP_NETWORK: z.string().default("cloud-platform-apps"),
  APP_PORT_RANGE: z.string().default("8001-8050"),
  APP_PUBLIC_HOST: z.string().default("localhost"),
  APP_DOMAIN: z.string().optional(),
  APP_PROBE_VIA: z.enum(["network", "host"]).default("network"),
  APP_PROBE_HOST: z.string().optional(),
  APP_MEMORY_MB: z.coerce.number().int().positive().default(512),
  APP_CPUS: z.coerce.number().positive().default(0.5),
  MAX_PROJECTS: z.coerce.number().int().positive().default(10),
  DEPLOY_HEALTH_TIMEOUT_SECONDS: z.coerce.number().int().positive().default(120),
  BUILD_TIMEOUT_SECONDS: z.coerce.number().int().positive().default(900),
  AUTO_STOP_IDLE_MINUTES: z.coerce.number().int().nonnegative().default(120),

  // Auth
  ADMIN_PASSWORD: z.string().optional(),
  SESSION_SECRET: z.string().optional(),
  SECURE_COOKIES: z.coerce.boolean().default(false),

  // AWS (for AWS driver)
  AWS_REGION: z.string().optional(),
  AWS_ACCOUNT_ID: z.string().optional(),
  PLATFORM_STACK_NAME: z.string().optional(),
  APPS_S3_BUCKET: z.string().optional(),
  APPS_SQS_QUEUE_PREFIX: z.string().optional(),
  APPS_DYNAMODB_TABLE: z.string().optional(),
  LAMBDA_WORKER_ROLE_ARN: z.string().optional(),
  LAMBDA_WORKER_FUNCTION: z.string().optional(),
});

export type Config = z.infer<typeof envSchema>;

let cachedConfig: Config | null = null;

export function getConfig(): Config {
  if (cachedConfig) return cachedConfig;
  const parsed = envSchema.parse(process.env);
  cachedConfig = parsed;
  return parsed;
}

export function resetConfig(): void {
  cachedConfig = null;
}