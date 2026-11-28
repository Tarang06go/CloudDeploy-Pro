import pg, { Pool, PoolClient, PoolConfig } from "pg";
import { getConfig } from "./config.js";
import { createLogger } from "./logger.js";

const logger = createLogger("database");

export interface DatabasePool {
  query<T extends pg.QueryResultRow = pg.QueryResultRow>(text: string, params?: unknown[]): Promise<pg.QueryResult<T>>;
  connect(): Promise<PoolClient>;
  end(): Promise<void>;
  on(event: "error", listener: (err: Error) => void): this;
}

function buildPoolConfig(): PoolConfig {
  const config = getConfig();
  const url = new URL(config.DATABASE_URL);
  if (config.DATABASE_PASSWORD) url.password = config.DATABASE_PASSWORD;

  const ssl =
    config.DATABASE_SSL === "require"
      ? { rejectUnauthorized: true, ca: config.DATABASE_SSL_CA_FILE ? undefined : undefined }
      : config.DATABASE_SSL === "allow"
      ? { rejectUnauthorized: false }
      : false;

  return {
    connectionString: url.toString(),
    max: config.DATABASE_POOL_MAX,
    ssl,
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 5_000,
    application_name: "cloud-platform",
  };
}

let poolInstance: Pool | null = null;

export function getPool(): Pool {
  if (!poolInstance) {
    poolInstance = new Pool(buildPoolConfig());
    poolInstance.on("error", (err) => logger.error({ err }, "unexpected database pool error"));
  }
  return poolInstance;
}

export function setPool(pool: Pool): void {
  poolInstance = pool;
}

export async function closePool(): Promise<void> {
  if (poolInstance) {
    await poolInstance.end();
    poolInstance = null;
  }
}

export async function runMigration(sql: string): Promise<void> {
  const pool = getPool();
  await pool.query(sql);
}

export async function withTransaction<T>(work: (client: PoolClient) => Promise<T>): Promise<T> {
  const pool = getPool();
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const result = await work(client);
    await client.query("COMMIT");
    return result;
  } catch (error) {
    await client.query("ROLLBACK").catch(() => {});
    throw error;
  } finally {
    client.release();
  }
}