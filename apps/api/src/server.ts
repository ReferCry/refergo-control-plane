import { parseEnv } from "./config/env.js";
import { buildApp } from "./http/app.js";
import { REAPER_INTERVAL_MS, runExpiredSessionReaper } from "./http/reaper.js";

const FORCE_EXIT_TIMEOUT_MS = 12_000;

async function main(): Promise<void> {
  const env = parseEnv(process.env);
  const app = await buildApp({ env });

  let reaperTimer: NodeJS.Timeout | undefined;
  let shuttingDown = false;

  const runReaperSafely = async (trigger: "startup" | "interval"): Promise<void> => {
    if (!app.pgPool || shuttingDown) {
      return;
    }
    try {
      const result = await runExpiredSessionReaper(app.pgPool);
      if (result.skipped) {
        app.log.info({ trigger }, "Reaper skipped: advisory lock held by another instance");
      } else if (result.deletedSessions > 0 || result.deletedIpLimits > 0) {
        app.log.info(
          {
            trigger,
            deletedSessions: result.deletedSessions,
            deletedIpLimits: result.deletedIpLimits,
          },
          "Expired sandbox records reaped",
        );
      }
    } catch (err) {
      app.log.warn({ err, trigger }, "Reaper run failed; continuing process execution");
    }
  };

  const shutdown = (signal: NodeJS.Signals): void => {
    if (shuttingDown) {
      return;
    }
    shuttingDown = true;
    app.log.info({ signal }, "Graceful shutdown initiated");

    if (reaperTimer) {
      clearInterval(reaperTimer);
      reaperTimer = undefined;
    }

    const forceTimer = setTimeout(() => {
      app.log.error("Force exiting after shutdown timeout");
      process.exit(1);
    }, FORCE_EXIT_TIMEOUT_MS);
    forceTimer.unref();

    app
      .close()
      .then(() => {
        clearTimeout(forceTimer);
        process.exit(0);
      })
      .catch((err: unknown) => {
        app.log.error({ err }, "Error during graceful shutdown");
        clearTimeout(forceTimer);
        process.exit(1);
      });
  };

  process.on("SIGTERM", () => shutdown("SIGTERM"));
  process.on("SIGINT", () => shutdown("SIGINT"));

  await app.listen({ port: env.PORT, host: env.HOST });
  app.log.info({ port: env.PORT, host: env.HOST }, "ReferGo Control Plane API listening");

  await runReaperSafely("startup");

  reaperTimer = setInterval(() => {
    void runReaperSafely("interval");
  }, REAPER_INTERVAL_MS);
  reaperTimer.unref();
}

main().catch((err: unknown) => {
  const message = err instanceof Error ? err.message : String(err);
  process.stderr.write(`Fatal startup error: ${message}\n`);
  process.exit(1);
});
