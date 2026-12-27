import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    environment: "node",
    include: ["tests/**/*.test.ts"],
    fileParallelism: false,
    sequence: {
      concurrent: false,
    },
    testTimeout: 15000,
    hookTimeout: 15000,
    env: {
      TEST_DATABASE_MIGRATION_URL:
        process.env["TEST_DATABASE_MIGRATION_URL"] ??
        "postgres://postgres:postgres@127.0.0.1:5432/refergo_control_plane",
      TEST_DATABASE_URL:
        process.env["TEST_DATABASE_URL"] ??
        "postgres://p1_app:p1_app_dev_password@127.0.0.1:5432/refergo_control_plane",
    },
    coverage: {
      provider: "v8",
      reporter: ["text", "json-summary"],
      include: [
        "src/modules/**/*.ts",
        "src/http/**/*.ts",
        "src/observability/**/*.ts",
      ],
      thresholds: {
        branches: 85,
      },
    },
  },
});
