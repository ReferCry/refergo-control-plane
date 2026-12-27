import type { FastifyInstance } from "fastify";
import type { ZodTypeProvider } from "fastify-type-provider-zod";
import { z } from "zod";
import { problemDetailsSchema, sendProblem } from "../http/errors.js";

const healthOkSchema = z.object({
  status: z.literal("ok"),
});

const readyOkSchema = z.object({
  status: z.literal("ready"),
});

export async function healthRoutes(fastify: FastifyInstance): Promise<void> {
  const app = fastify.withTypeProvider<ZodTypeProvider>();

  app.get(
    "/healthz",
    {
      schema: {
        operationId: "getHealthz",
        tags: ["Health"],
        summary: "Process liveness probe",
        security: [],
        response: {
          200: healthOkSchema,
        },
      },
    },
    async () => ({ status: "ok" as const }),
  );

  app.get(
    "/readyz",
    {
      schema: {
        operationId: "getReadyz",
        tags: ["Health"],
        summary: "Database readiness probe",
        security: [],
        response: {
          200: readyOkSchema,
          503: problemDetailsSchema,
        },
      },
    },
    async (request, reply) => {
      if (!fastify.pgPool) {
        reply.header("Retry-After", "15");
        return sendProblem(reply, request.id, {
          type: "https://refergo-ops.refer-pc.dev/problems/service-unavailable",
          title: "Service Unavailable",
          status: 503,
          detail: "Database pool is not initialized.",
        });
      }

      try {
        const baselineResult = await fastify.pgPool.query<{ has_agencies: boolean }>(
          "SELECT EXISTS (SELECT 1 FROM refergo_bot.agencies) AS has_agencies",
        );
        const hasAgencies = baselineResult.rows[0]?.has_agencies === true;
        await fastify.pgPool.query("SELECT 1 FROM refergo_ops.demo_sessions LIMIT 0");

        if (!hasAgencies) {
          reply.header("Retry-After", "15");
          return sendProblem(reply, request.id, {
            type: "https://refergo-ops.refer-pc.dev/problems/service-unavailable",
            title: "Service Unavailable",
            status: 503,
            detail: "Baseline agencies table is empty.",
          });
        }

        return { status: "ready" as const };
      } catch (err) {
        request.log.warn({ err }, "Readiness check failed");
        reply.header("Retry-After", "15");
        return sendProblem(reply, request.id, {
          type: "https://refergo-ops.refer-pc.dev/problems/service-unavailable",
          title: "Service Unavailable",
          status: 503,
          detail: "Database readiness check failed.",
        });
      }
    },
  );
}
