import path from "node:path";
import { fileURLToPath } from "node:url";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import pg from "pg";

const { Pool } = pg;

export async function runMigrations(connectionString: string): Promise<void> {
  const pool = new Pool({
    connectionString,
    max: 1,
    idleTimeoutMillis: 10_000,
    connectionTimeoutMillis: 5_000,
  });

  try {
    await pool.query("CREATE SCHEMA IF NOT EXISTS refergo_ops");
    const db = drizzle({ client: pool });
    const currentDir = path.dirname(fileURLToPath(import.meta.url));
    const migrationsFolder = path.resolve(currentDir, "../../drizzle");
    await migrate(db, {
      migrationsFolder,
      migrationsSchema: "refergo_ops",
    });
  } finally {
    await pool.end();
  }
}

const isMainModule =
  typeof process.argv[1] === "string" &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isMainModule) {
  const migrationUrl = process.env["DATABASE_MIGRATION_URL"];
  if (!migrationUrl || migrationUrl.trim() === "") {
    process.stderr.write("ERROR: DATABASE_MIGRATION_URL is required to run migrations.\n");
    process.exit(1);
  }
  runMigrations(migrationUrl)
    .then(() => {
      process.stdout.write("Drizzle migrations for refergo_ops applied successfully.\n");
    })
    .catch((err: unknown) => {
      const message = err instanceof Error ? err.message : String(err);
      process.stderr.write(`Migration failed: ${message}\n`);
      process.exit(1);
    });
}
