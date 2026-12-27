import { randomUUID } from "node:crypto";
import type { FastifyInstance } from "fastify";
import type { ZodTypeProvider } from "fastify-type-provider-zod";
import { z } from "zod";
import { problemDetailsSchema } from "../../http/errors.js";
import { requirePgPool } from "../../http/plugins/db.plugin.js";
import {
  getCookieName,
  lockDemoSession,
  setDemoCookie,
  verifyDemoCookie,
} from "../../http/plugins/demo-session.plugin.js";
import {
  enforceSessionCreationLimits,
  extractClientIp,
  hashClientIp,
} from "../../http/plugins/rate-limit.plugin.js";
import { seedPaymentReviewsForSession } from "../payment-reviews/payment-reviews.fixtures.js";

const emptyObjectBodySchema = z.object({}).strict();

const sandboxSessionResponseSchema = z.object({
  expiresAt: z.string(),
  ttlMinutes: z.number().int().positive(),
  isNew: z.boolean(),
  features: z.object({
    paymentReviews: z.boolean(),
  }),
});

const sandboxResetResponseSchema = z.object({
  resetAt: z.string(),
  clearedDeltas: z.number().int().nonnegative(),
  seededPaymentReviews: z.number().int().nonnegative(),
});

export async function sandboxRoutes(fastify: FastifyInstance): Promise<void> {
  const app = fastify.withTypeProvider<ZodTypeProvider>();

  app.post(
    "/api/v1/sandbox/session",
    {
      schema: {
        operationId: "initSandboxSession",
        tags: ["Sandbox"],
        summary: "Initialize or reuse an isolated demo sandbox session",
        security: [],
        body: emptyObjectBodySchema,
        response: {
          200: sandboxSessionResponseSchema,
          400: problemDetailsSchema,
          403: problemDetailsSchema,
          415: problemDetailsSchema,
          429: problemDetailsSchema,
          503: problemDetailsSchema,
        },
      },
    },
    async (request, reply) => {
      const pool = requirePgPool(fastify);
      const env = fastify.appEnv;
      const cookieName = getCookieName(env.COOKIE_MODE);
      const rawCookie = request.cookies?.[cookieName];
      const verified = verifyDemoCookie(
        rawCookie,
        env.DEMO_COOKIE_SECRET,
        env.DEMO_COOKIE_SECRET_PREVIOUS,
      );

      if (verified) {
        const existing = await pool.query<{ id: string; expires_at: Date }>(
          `SELECT id, expires_at
           FROM refergo_ops.demo_sessions
           WHERE id = $1 AND expires_at > NOW()`,
          [verified.sessionId],
        );
        const row = existing.rows[0];
        if (row) {
          if (verified.usedPreviousKey) {
            setDemoCookie(reply, env, row.id, row.expires_at);
          }
          return {
            expiresAt: row.expires_at.toISOString(),
            ttlMinutes: env.SESSION_TTL_MINUTES,
            isNew: false,
            features: {
              paymentReviews: env.ENABLE_PAYMENT_REVIEWS,
            },
          };
        }
      }

      const clientIp = extractClientIp(request, env);
      const ipHash = hashClientIp(clientIp, env.IP_HASH_SECRET);
      const sessionId = randomUUID();

      const client = await pool.connect();
      let expiresAt: Date;
      try {
        await client.query("BEGIN");
        await enforceSessionCreationLimits(client, ipHash, env);

        const inserted = await client.query<{ expires_at: Date }>(
          `INSERT INTO refergo_ops.demo_sessions (id, ip_hash, created_at, expires_at)
           VALUES ($1, $2, NOW(), NOW() + make_interval(mins => $3))
           RETURNING expires_at`,
          [sessionId, ipHash, env.SESSION_TTL_MINUTES],
        );
        expiresAt = inserted.rows[0]?.expires_at ?? new Date(Date.now() + env.SESSION_TTL_MINUTES * 60_000);

        if (env.ENABLE_PAYMENT_REVIEWS) {
          await seedPaymentReviewsForSession(client, sessionId);
        }

        await client.query("COMMIT");
      } catch (err) {
        await client.query("ROLLBACK").catch(() => undefined);
        throw err;
      } finally {
        client.release();
      }

      setDemoCookie(reply, env, sessionId, expiresAt);

      return {
        expiresAt: expiresAt.toISOString(),
        ttlMinutes: env.SESSION_TTL_MINUTES,
        isNew: true,
        features: {
          paymentReviews: env.ENABLE_PAYMENT_REVIEWS,
        },
      };
    },
  );

  app.post(
    "/api/v1/sandbox/reset",
    {
      preHandler: [fastify.requireDemoSession, fastify.rateLimit()],
      schema: {
        operationId: "resetSandboxSession",
        tags: ["Sandbox"],
        summary: "Reset all caller session deltas and reseed enabled P1 fixtures",
        body: emptyObjectBodySchema,
        response: {
          200: sandboxResetResponseSchema,
          400: problemDetailsSchema,
          401: problemDetailsSchema,
          403: problemDetailsSchema,
          415: problemDetailsSchema,
          429: problemDetailsSchema,
          503: problemDetailsSchema,
        },
      },
    },
    async (request) => {
      const pool = requirePgPool(fastify);
      const demoSessionId = request.demoSessionId!;
      const env = fastify.appEnv;

      const client = await pool.connect();
      let clearedDeltas: number;
      let seededPaymentReviews = 0;

      try {
        await client.query("BEGIN");
        await lockDemoSession(client, demoSessionId);

        const delTakeover = await client.query(
          "DELETE FROM refergo_ops.session_takeover_overrides WHERE demo_session_id = $1",
          [demoSessionId],
        );
        const delEsc = await client.query(
          "DELETE FROM refergo_ops.escalation_triage_overrides WHERE demo_session_id = $1",
          [demoSessionId],
        );
        const delDeliv = await client.query(
          "DELETE FROM refergo_ops.delivery_resolution_overrides WHERE demo_session_id = $1",
          [demoSessionId],
        );
        await client.query(
          "DELETE FROM refergo_ops.payment_reviews WHERE demo_session_id = $1",
          [demoSessionId],
        );
        await client.query(
          "DELETE FROM refergo_ops.audit_log WHERE demo_session_id = $1",
          [demoSessionId],
        );

        clearedDeltas =
          (delTakeover.rowCount ?? 0) + (delEsc.rowCount ?? 0) + (delDeliv.rowCount ?? 0);

        if (env.ENABLE_PAYMENT_REVIEWS) {
          seededPaymentReviews = await seedPaymentReviewsForSession(client, demoSessionId);
        }

        await client.query("COMMIT");
      } catch (err) {
        await client.query("ROLLBACK").catch(() => undefined);
        throw err;
      } finally {
        client.release();
      }

      return {
        resetAt: new Date().toISOString(),
        clearedDeltas,
        seededPaymentReviews,
      };
    },
  );
}
