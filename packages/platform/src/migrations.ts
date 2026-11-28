import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { getPool, withTransaction } from "./database.js";
import { createLogger } from "./logger.js";

const logger = createLogger("migrations");

const __dirname = join(fileURLToPath(import.meta.url), "..");

const MIGRATIONS = [
  "001_projects_and_deployments.sql",
  "002_row_level_security.sql",
  "003_repository_sources.sql",
  "004_compose.sql",
  "005_app_management.sql",
  "006_background_jobs.sql",
] as const;

export async function runMigrations(): Promise<void> {
  const pool = getPool();

  await pool.query(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version TEXT PRIMARY KEY,
      applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);

  const { rows } = await pool.query<{ version: string }>("SELECT version FROM schema_migrations ORDER BY version");
  const applied = new Set(rows.map((r) => r.version));

  for (const migration of MIGRATIONS) {
    if (applied.has(migration)) continue;

    logger.info({ migration }, "applying migration");
    const sql = readFileSync(join(__dirname, "migrations", migration), "utf8");

    await withTransaction(async (client) => {
      await client.query(sql);
      await client.query("INSERT INTO schema_migrations (version) VALUES ($1)", [migration]);
    });

    logger.info({ migration }, "migration applied");
  }
}

export async function getMigrationStatus(): Promise<{ version: string; applied: boolean }[]> {
  const pool = getPool();
  const { rows } = await pool.query<{ version: string }>("SELECT version FROM schema_migrations ORDER BY version");
  const applied = new Set(rows.map((r) => r.version));
  return MIGRATIONS.map((version) => ({ version, applied: applied.has(version) }));
}