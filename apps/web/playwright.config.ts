import { defineConfig, devices } from "@playwright/test";

const apiEnv = {
  NODE_ENV: "development",
  PORT: "3000",
  HOST: "0.0.0.0",
  DATABASE_URL:
    process.env.DATABASE_URL ??
    "postgres://p1_app:p1_app_dev_password@localhost:5432/refergo_control_plane",
  DEMO_COOKIE_SECRET:
    process.env.DEMO_COOKIE_SECRET ??
    "0000000000000000000000000000000000000000000000000000000000000001",
  IP_HASH_SECRET:
    process.env.IP_HASH_SECRET ??
    "0000000000000000000000000000000000000000000000000000000000000002",
  SESSION_KEY_SECRET:
    process.env.SESSION_KEY_SECRET ??
    "0000000000000000000000000000000000000000000000000000000000000003",
  CORS_ORIGIN: "http://localhost:4173",
  COOKIE_MODE: "local_dev",
  TRUST_CLOUDFLARE_HEADERS: "false",
  TRUSTED_PROXY_CIDRS: "127.0.0.1/32,::1/128",
  ENABLE_PAYMENT_REVIEWS: process.env.ENABLE_PAYMENT_REVIEWS ?? "false",
  MAX_DELTAS_PER_SESSION: "200",
  MAX_AUDIT_LOG_PER_SESSION: "500",
  GLOBAL_MAX_ACTIVE_SESSIONS: "2000",
  RATE_LIMIT_MUTATIONS_PER_MIN: "60",
  SESSION_TTL_MINUTES: "45",
  IP_SESSIONS_PER_HOUR: "20",
};

export default defineConfig({
  testDir: "./e2e",
  fullyParallel: false,
  workers: 1,
  retries: process.env.CI ? 1 : 0,
  timeout: 45_000,
  expect: {
    timeout: 10_000,
  },
  reporter: process.env.CI ? "github" : "list",
  use: {
    baseURL: "http://localhost:4173",
    trace: "retain-on-failure",
  },
  projects: [
    {
      name: "desktop",
      use: {
        ...devices["Desktop Chrome"],
        viewport: { width: 1280, height: 800 },
      },
    },
    {
      name: "mobile",
      use: {
        browserName: "chromium",
        viewport: { width: 390, height: 844 },
        isMobile: true,
        hasTouch: true,
      },
    },
  ],
  webServer: [
    {
      command: "node ../api/dist/server.js",
      url: "http://localhost:3000/readyz",
      reuseExistingServer: !process.env.CI,
      timeout: 30_000,
      env: apiEnv,
    },
    {
      command:
        "VITE_API_BASE_URL=http://localhost:3000 pnpm exec vite build && pnpm exec vite preview --host localhost --port 4173 --strictPort",
      url: "http://localhost:4173",
      reuseExistingServer: !process.env.CI,
      timeout: 60_000,
    },
  ],
});
