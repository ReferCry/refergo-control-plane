import { defineConfig } from "drizzle-kit";

export default defineConfig({
  schema: "./src/db/refergo-ops.schema.ts",
  out: "./drizzle",
  dialect: "postgresql",
  schemaFilter: ["refergo_ops"],
  migrations: {
    schema: "refergo_ops",
  },
  dbCredentials: {
    url:
      process.env["DATABASE_MIGRATION_URL"] ??
      "postgres://postgres:postgres@127.0.0.1:5432/refergo_control_plane",
  },
});
