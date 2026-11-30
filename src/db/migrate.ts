import { readFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { closeDb, db, transaction } from "./pool.js";
import { logger } from "../logger.js";

const here = dirname(fileURLToPath(import.meta.url));
const schemaPath = join(here, "schema.sql");
const MIGRATION_VERSION = "0001_core";

export async function migrate(): Promise<void> {
  const sql = await readFile(schemaPath, "utf8");
  await transaction(async (client) => {
    await client.query("SELECT pg_advisory_xact_lock($1)", [72_001]);
    await client.query(sql);
    await client.query(
      `INSERT INTO bot_meta (key, value) VALUES ('schema_version', $1::jsonb)
       ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`,
      [JSON.stringify({ version: MIGRATION_VERSION })],
    );
  });
  logger().info({ version: MIGRATION_VERSION }, "database schema is up to date");
}

const invokedDirectly = process.argv[1] !== undefined && process.argv[1].endsWith("migrate.ts");

if (invokedDirectly || process.argv[1]?.endsWith("migrate.js")) {
  migrate()
    .then(async () => {
      logger().info("migration finished");
      await closeDb();
    })
    .catch(async (error) => {
      logger().error({ err: error }, "migration failed");
      await closeDb().catch(() => undefined);
      process.exitCode = 1;
    });
}

export { db };
