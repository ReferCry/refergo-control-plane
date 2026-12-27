import type { FastifyInstance } from "fastify";
import fp from "fastify-plugin";
import type pg from "pg";
import { createDrizzleDb, createPgPool, type AppDb } from "../../db/pool.js";
import { serviceUnavailable } from "../errors.js";

declare module "fastify" {
  interface FastifyInstance {
    pgPool: pg.Pool | null;
    db: AppDb | null;
  }
}

export interface DbPluginOptions {
  connectionString: string;
  skipDb?: boolean | undefined;
}

export function requirePgPool(fastify: FastifyInstance): pg.Pool {
  if (!fastify.pgPool) {
    throw serviceUnavailable("Database pool is not initialized.");
  }
  return fastify.pgPool;
}

export const dbPlugin = fp<DbPluginOptions>(
  async function dbPluginImpl(fastify: FastifyInstance, options: DbPluginOptions): Promise<void> {
    if (options.skipDb) {
      fastify.decorate("pgPool", null);
      fastify.decorate("db", null);
      return;
    }

    const pool = createPgPool(options.connectionString);
    const db = createDrizzleDb(pool);

    fastify.decorate("pgPool", pool);
    fastify.decorate("db", db);

    fastify.addHook("onClose", async () => {
      await pool.end();
    });
  },
  { name: "db-plugin" },
);
