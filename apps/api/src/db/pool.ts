import pg from "pg";
import { drizzle, type NodePgDatabase } from "drizzle-orm/node-postgres";

const { Pool } = pg;

export type AppDb = NodePgDatabase;

export function createPgPool(connectionString: string): pg.Pool {
  return new Pool({
    connectionString,
    max: 5,
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 5_000,
  });
}

export function createDrizzleDb(pool: pg.Pool): AppDb {
  return drizzle({ client: pool });
}
