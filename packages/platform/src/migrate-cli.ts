import { runMigrations, getMigrationStatus } from "./migrations.js";
import { getConfig, resetConfig } from "./config.js";
import { closePool } from "./database.js";
import { createLogger } from "./logger.js";

const logger = createLogger("migrate-cli");

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const command = args[0] ?? "up";

  try {
    switch (command) {
      case "up":
        await runMigrations();
        logger.info("All migrations applied successfully");
        break;
      case "status":
        const status = await getMigrationStatus();
        console.table(status);
        break;
      case "down":
        logger.error("Downgrade not supported. Use database backup/restore instead.");
        process.exit(1);
      default:
        logger.error({ command }, "Unknown command. Use: up, status");
        process.exit(1);
    }
  } catch (error) {
    logger.error({ err: error }, "Migration failed");
    process.exit(1);
  } finally {
    await closePool();
  }
}

main();