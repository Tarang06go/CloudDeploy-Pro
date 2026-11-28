import { describe, it, expect, beforeAll, afterAll, beforeEach } from "vitest";
import { getPool, closePool, withTransaction, runMigration, setPool } from "./database.js";
import { resetConfig } from "./config.js";

// This test requires a running PostgreSQL database
// Set TEST_DATABASE_URL to run: postgres://user:pass@localhost:5432/dbname

const TEST_DB_URL = process.env.TEST_DATABASE_URL;

if (!TEST_DB_URL) {
  console.log("Skipping database tests: TEST_DATABASE_URL not set");
} else {
  describe("database", () => {
    beforeAll(() => {
      resetConfig();
      process.env.DATABASE_URL = TEST_DB_URL;
    });

    afterAll(async () => {
      await closePool();
    });

    beforeEach(async () => {
      const pool = getPool();
      await pool.query("DROP TABLE IF EXISTS test_table CASCADE");
    });

    it("connects and runs queries", async () => {
      const pool = getPool();
      const result = await pool.query("SELECT 1 as num, 'hello' as text");
      expect(result.rows).toHaveLength(1);
      expect(result.rows[0].num).toBe(1);
      expect(result.rows[0].text).toBe("hello");
    });

    it("runs migrations", async () => {
      await runMigration(`
        CREATE TABLE test_table (
          id SERIAL PRIMARY KEY,
          name TEXT NOT NULL
        )
      `);
      const pool = getPool();
      await pool.query("INSERT INTO test_table (name) VALUES ('test')");
      const result = await pool.query("SELECT * FROM test_table");
      expect(result.rows).toHaveLength(1);
      expect(result.rows[0].name).toBe("test");
    });

    it("supports transactions with rollback", async () => {
      const pool = getPool();
      await pool.query("CREATE TABLE test_table (id SERIAL PRIMARY KEY, name TEXT NOT NULL)");

      await expect(
        withTransaction(async (client) => {
          await client.query("INSERT INTO test_table (name) VALUES ('tx1')");
          throw new Error("intentional rollback");
        }),
      ).rejects.toThrow("intentional rollback");

      const result = await pool.query("SELECT * FROM test_table");
      expect(result.rows).toHaveLength(0);
    });

    it("supports transactions with commit", async () => {
      const pool = getPool();
      await pool.query("CREATE TABLE test_table (id SERIAL PRIMARY KEY, name TEXT NOT NULL)");

      await withTransaction(async (client) => {
        await client.query("INSERT INTO test_table (name) VALUES ('tx2')");
      });

      const result = await pool.query("SELECT * FROM test_table");
      expect(result.rows).toHaveLength(1);
      expect(result.rows[0].name).toBe("tx2");
    });
  });
}