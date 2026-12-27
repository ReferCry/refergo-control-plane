import type { FastifyInstance } from "fastify";
import type { ZodTypeProvider } from "fastify-type-provider-zod";
import { z } from "zod";
import {
  badRequest,
  conflict,
  notFound,
  problemDetailsSchema,
} from "../../http/errors.js";
import { requirePgPool } from "../../http/plugins/db.plugin.js";
import { appendAuditLog, lockDemoSession } from "../../http/plugins/demo-session.plugin.js";
import {
  noteSchema,
  paginatedResponseSchema,
  paginationQuerySchema,
  parsePositiveIntId,
  positiveIntIdParamsSchema,
} from "../shared/schemas.js";
import { seedPaymentReviewsForSession } from "./payment-reviews.fixtures.js";

const paymentReviewItemSchema = z.object({
  id: z.number().int().positive(),
  orderId: z.number().int().positive(),
  provider: z.enum(["yape", "plin"]),
  amountPen: z.string(),
  operationCode: z.string(),
  fixtureSvgKey: z.string(),
  status: z.enum(["PENDING_REVIEW", "VERIFIED", "REJECTED_FRAUD"]),
  rejectionReason: z.string().nullable(),
  version: z.number().int().positive(),
  updatedAt: z.string(),
});

const patchPaymentReviewBodySchema = z.object({
  status: z.enum(["VERIFIED", "REJECTED_FRAUD"]),
  expectedVersion: z.number().int().positive(),
  rejectionReason: noteSchema.optional(),
});

export async function paymentReviewsRoutes(fastify: FastifyInstance): Promise<void> {
  const app = fastify.withTypeProvider<ZodTypeProvider>();

  app.get(
    "/api/v1/payment-reviews",
    {
      preHandler: [fastify.requireDemoSession],
      schema: {
        operationId: "listPaymentReviews",
        tags: ["Payment Reviews"],
        summary: "List synthetic Yape/Plin payment review fixtures (P1 feature flag gated)",
        querystring: paginationQuerySchema,
        response: {
          200: paginatedResponseSchema(paymentReviewItemSchema),
          400: problemDetailsSchema,
          401: problemDetailsSchema,
          404: problemDetailsSchema,
          503: problemDetailsSchema,
        },
      },
    },
    async (request) => {
      const env = fastify.appEnv;
      if (!env.ENABLE_PAYMENT_REVIEWS) {
        throw notFound("Payment reviews feature is disabled.");
      }
      const pool = requirePgPool(fastify);

      const demoSessionId = request.demoSessionId!;
      const { limit, offset } = request.query;

      const seedClient = await pool.connect();
      try {
        await seedPaymentReviewsForSession(seedClient, demoSessionId);
      } finally {
        seedClient.release();
      }

      const [totalRes, rowsRes] = await Promise.all([
        pool.query<{ total: number }>(
          "SELECT COUNT(*)::int AS total FROM refergo_ops.payment_reviews WHERE demo_session_id = $1",
          [demoSessionId],
        ),
        pool.query<{
          id: string;
          order_id: string;
          provider: "yape" | "plin";
          amount_pen: string;
          operation_code: string;
          fixture_svg_key: string;
          status: "PENDING_REVIEW" | "VERIFIED" | "REJECTED_FRAUD";
          rejection_reason: string | null;
          version: number;
          updated_at: Date;
        }>(
          `SELECT id::text, order_id::text, provider, amount_pen::text, operation_code, fixture_svg_key, status, rejection_reason, version, updated_at
           FROM refergo_ops.payment_reviews
           WHERE demo_session_id = $1
           ORDER BY id ASC
           LIMIT $2 OFFSET $3`,
          [demoSessionId, limit, offset],
        ),
      ]);

      return {
        items: rowsRes.rows.map((row) => ({
          id: Number(row.id),
          orderId: Number(row.order_id),
          provider: row.provider,
          amountPen: row.amount_pen,
          operationCode: row.operation_code,
          fixtureSvgKey: row.fixture_svg_key,
          status: row.status,
          rejectionReason: row.rejection_reason,
          version: row.version,
          updatedAt: row.updated_at.toISOString(),
        })),
        total: totalRes.rows[0]?.total ?? 0,
        limit,
        offset,
      };
    },
  );

  app.patch(
    "/api/v1/payment-reviews/:id",
    {
      preHandler: [fastify.requireDemoSession, fastify.rateLimit()],
      schema: {
        operationId: "reviewPayment",
        tags: ["Payment Reviews"],
        summary: "Verify or reject a synthetic payment receipt with CAS version protection",
        params: positiveIntIdParamsSchema,
        body: patchPaymentReviewBodySchema,
        response: {
          200: paymentReviewItemSchema,
          400: problemDetailsSchema,
          401: problemDetailsSchema,
          403: problemDetailsSchema,
          404: problemDetailsSchema,
          409: problemDetailsSchema,
          415: problemDetailsSchema,
          429: problemDetailsSchema,
          503: problemDetailsSchema,
        },
      },
    },
    async (request) => {
      const env = fastify.appEnv;
      if (!env.ENABLE_PAYMENT_REVIEWS) {
        throw notFound("Payment reviews feature is disabled.");
      }
      const pool = requirePgPool(fastify);

      const demoSessionId = request.demoSessionId!;
      const reviewId = parsePositiveIntId(request.params.id);
      const { status: nextStatus, expectedVersion, rejectionReason } = request.body;

      let reasonToPersist: string | null = null;
      if (nextStatus === "VERIFIED") {
        if (rejectionReason !== undefined) {
          throw badRequest("rejectionReason must not be provided when status is VERIFIED.");
        }
      } else {
        const trimmed = (rejectionReason ?? "").trim();
        if (trimmed.length < 1 || trimmed.length > 500) {
          throw badRequest("rejectionReason (1..500 trimmed chars) is required for REJECTED_FRAUD.");
        }
        reasonToPersist = trimmed;
      }

      const client = await pool.connect();
      try {
        await client.query("BEGIN");
        await lockDemoSession(client, demoSessionId);

        const existingRes = await client.query<{
          id: string;
          status: "PENDING_REVIEW" | "VERIFIED" | "REJECTED_FRAUD";
          rejection_reason: string | null;
          version: number;
        }>(
          `SELECT id::text, status, rejection_reason, version
           FROM refergo_ops.payment_reviews
           WHERE id = $1 AND demo_session_id = $2`,
          [reviewId, demoSessionId],
        );
        const existing = existingRes.rows[0];
        if (!existing) {
          throw notFound(`Payment review ${reviewId} was not found.`);
        }

        const updatedRes = await client.query<{
          id: string;
          order_id: string;
          provider: "yape" | "plin";
          amount_pen: string;
          operation_code: string;
          fixture_svg_key: string;
          status: "PENDING_REVIEW" | "VERIFIED" | "REJECTED_FRAUD";
          rejection_reason: string | null;
          version: number;
          updated_at: Date;
        }>(
          `UPDATE refergo_ops.payment_reviews
           SET status = $4,
               rejection_reason = $5,
               version = version + 1,
               updated_at = NOW()
           WHERE id = $1
             AND demo_session_id = $2
             AND status = 'PENDING_REVIEW'
             AND version = $3
           RETURNING id::text, order_id::text, provider, amount_pen::text, operation_code, fixture_svg_key, status, rejection_reason, version, updated_at`,
          [reviewId, demoSessionId, expectedVersion, nextStatus, reasonToPersist],
        );
        const updated = updatedRes.rows[0];
        if (!updated) {
          throw conflict(`Payment review ${reviewId} is not pending or version mismatch.`);
        }

        await appendAuditLog(
          client,
          {
            demoSessionId,
            requestId: request.id,
            action: nextStatus === "VERIFIED" ? "PAYMENT_VERIFIED" : "PAYMENT_REJECTED_FRAUD",
            entityType: "payment_review",
            entityId: String(reviewId),
            beforeState: {
              status: existing.status,
              rejectionReason: existing.rejection_reason,
              version: existing.version,
            },
            afterState: {
              status: updated.status,
              rejectionReason: updated.rejection_reason,
              version: updated.version,
            },
          },
          env.MAX_AUDIT_LOG_PER_SESSION,
        );

        await client.query("COMMIT");

        return {
          id: Number(updated.id),
          orderId: Number(updated.order_id),
          provider: updated.provider,
          amountPen: updated.amount_pen,
          operationCode: updated.operation_code,
          fixtureSvgKey: updated.fixture_svg_key,
          status: updated.status,
          rejectionReason: updated.rejection_reason,
          version: updated.version,
          updatedAt: updated.updated_at.toISOString(),
        };
      } catch (err) {
        await client.query("ROLLBACK").catch(() => undefined);
        throw err;
      } finally {
        client.release();
      }
    },
  );
}
