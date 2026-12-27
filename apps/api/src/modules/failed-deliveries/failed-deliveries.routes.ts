import type { FastifyInstance } from "fastify";
import type { ZodTypeProvider } from "fastify-type-provider-zod";
import { z } from "zod";
import {
  conflict,
  notFound,
  problemDetailsSchema,
} from "../../http/errors.js";
import { requirePgPool } from "../../http/plugins/db.plugin.js";
import {
  appendAuditLog,
  enforceDeltaInsertCap,
  lockDemoSession,
} from "../../http/plugins/demo-session.plugin.js";
import {
  asRecord,
  extractOptionalNumber,
  extractOptionalString,
  noteSchema,
  paginatedResponseSchema,
  paginationQuerySchema,
  parsePositiveIntId,
  positiveIntIdParamsSchema,
} from "../shared/schemas.js";

const payloadMetaSchema = z.object({
  workflow: z.string().optional(),
  nodeName: z.string().optional(),
  retryCount: z.number().int().nonnegative().optional(),
});

const failedDeliveryItemSchema = z.object({
  id: z.number().int().positive(),
  channel: z.string(),
  errorCode: z.string(),
  resolved: z.boolean(),
  resolutionNote: z.string().nullable(),
  payloadMeta: payloadMetaSchema,
  createdAt: z.string(),
});

const patchFailedDeliveryBodySchema = z.object({
  resolved: z.literal(true),
  resolutionNote: noteSchema.optional(),
});

const listFailedDeliveriesQuerySchema = paginationQuerySchema.extend({
  resolved: z
    .enum(["true", "false"])
    .transform((v) => v === "true")
    .optional(),
});

function buildPayloadMeta(raw: unknown): z.output<typeof payloadMetaSchema> {
  const rec = asRecord(raw);
  const out: z.output<typeof payloadMetaSchema> = {};
  const workflow = extractOptionalString(rec, "workflow");
  const nodeName = extractOptionalString(rec, "nodeName");
  const retryCount = extractOptionalNumber(rec, "retryCount");
  if (workflow !== undefined) out.workflow = workflow;
  if (nodeName !== undefined) out.nodeName = nodeName;
  if (retryCount !== undefined) out.retryCount = Math.trunc(retryCount);
  return out;
}

export async function failedDeliveriesRoutes(fastify: FastifyInstance): Promise<void> {
  const app = fastify.withTypeProvider<ZodTypeProvider>();

  app.get(
    "/api/v1/failed-deliveries",
    {
      preHandler: [fastify.requireDemoSession],
      schema: {
        operationId: "listFailedDeliveries",
        tags: ["Failed Deliveries"],
        summary: "List failed deliveries overlaid with session resolution overrides",
        querystring: listFailedDeliveriesQuerySchema,
        response: {
          200: paginatedResponseSchema(failedDeliveryItemSchema),
          400: problemDetailsSchema,
          401: problemDetailsSchema,
          503: problemDetailsSchema,
        },
      },
    },
    async (request) => {
      const pool = requirePgPool(fastify);
      const demoSessionId = request.demoSessionId!;
      const { resolved, limit, offset } = request.query;

      const params: unknown[] = [demoSessionId];
      let whereClause = "";
      if (resolved !== undefined) {
        params.push(resolved);
        whereClause = `WHERE COALESCE(dro.resolved, fd.resolved) = $${params.length}`;
      }

      const totalRes = await pool.query<{ total: number }>(
        `SELECT COUNT(*)::int AS total
         FROM refergo_bot.failed_deliveries fd
         LEFT JOIN refergo_ops.delivery_resolution_overrides dro
           ON dro.demo_session_id = $1 AND dro.failed_delivery_id = fd.id
         ${whereClause}`,
        params,
      );

      const listParams = [...params, limit, offset];
      const rowsRes = await pool.query<{
        id: string;
        workflow_id: string;
        error_code: string;
        effective_resolved: boolean;
        resolution_note: string | null;
        payload_meta: unknown;
        created_at: Date;
      }>(
        `SELECT
           fd.id::text,
           fd.workflow_id,
           fd.error_code,
           COALESCE(dro.resolved, fd.resolved) AS effective_resolved,
           dro.resolution_note,
           fd.payload_meta,
           fd.created_at
         FROM refergo_bot.failed_deliveries fd
         LEFT JOIN refergo_ops.delivery_resolution_overrides dro
           ON dro.demo_session_id = $1 AND dro.failed_delivery_id = fd.id
         ${whereClause}
         ORDER BY fd.created_at DESC, fd.id DESC
         LIMIT $${listParams.length - 1} OFFSET $${listParams.length}`,
        listParams,
      );

      return {
        items: rowsRes.rows.map((row) => {
          const meta = asRecord(row.payload_meta);
          const channel = extractOptionalString(meta, "channel") ?? "unknown";
          return {
            id: Number(row.id),
            channel,
            errorCode: row.error_code,
            resolved: row.effective_resolved,
            resolutionNote: row.resolution_note,
            payloadMeta: buildPayloadMeta(row.payload_meta),
            createdAt: row.created_at.toISOString(),
          };
        }),
        total: totalRes.rows[0]?.total ?? 0,
        limit,
        offset,
      };
    },
  );

  app.patch(
    "/api/v1/failed-deliveries/:id",
    {
      preHandler: [fastify.requireDemoSession, fastify.rateLimit()],
      schema: {
        operationId: "resolveFailedDelivery",
        tags: ["Failed Deliveries"],
        summary: "Mark a failed delivery as resolved in the caller sandbox session",
        params: positiveIntIdParamsSchema,
        body: patchFailedDeliveryBodySchema,
        response: {
          200: failedDeliveryItemSchema,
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
      const pool = requirePgPool(fastify);
      const demoSessionId = request.demoSessionId!;
      const env = fastify.appEnv;
      const failedDeliveryId = parsePositiveIntId(request.params.id);
      const noteValue = request.body.resolutionNote ?? null;

      const client = await pool.connect();
      try {
        await client.query("BEGIN");
        await lockDemoSession(client, demoSessionId);

        const baseRes = await client.query<{
          id: string;
          error_code: string;
          resolved: boolean;
          payload_meta: unknown;
          created_at: Date;
        }>(
          `SELECT id::text, error_code, resolved, payload_meta, created_at
           FROM refergo_bot.failed_deliveries
           WHERE id = $1`,
          [failedDeliveryId],
        );
        const base = baseRes.rows[0];
        if (!base) {
          throw notFound(`Failed delivery ${failedDeliveryId} was not found.`);
        }

        const existingRes = await client.query<{
          resolved: boolean;
          resolution_note: string | null;
        }>(
          `SELECT resolved, resolution_note
           FROM refergo_ops.delivery_resolution_overrides
           WHERE demo_session_id = $1 AND failed_delivery_id = $2`,
          [demoSessionId, failedDeliveryId],
        );
        const existing = existingRes.rows[0];
        const effectiveResolved = existing?.resolved ?? base.resolved;
        if (effectiveResolved) {
          throw conflict(`Failed delivery ${failedDeliveryId} is already resolved.`);
        }

        if (!existing) {
          await enforceDeltaInsertCap(client, demoSessionId, env.MAX_DELTAS_PER_SESSION);
        }

        await client.query(
          `INSERT INTO refergo_ops.delivery_resolution_overrides
             (demo_session_id, failed_delivery_id, resolved, resolution_note, updated_at)
           VALUES ($1, $2, TRUE, $3, NOW())
           ON CONFLICT (demo_session_id, failed_delivery_id)
           DO UPDATE SET
             resolved = TRUE,
             resolution_note = EXCLUDED.resolution_note,
             updated_at = NOW()`,
          [demoSessionId, failedDeliveryId, noteValue],
        );

        await appendAuditLog(
          client,
          {
            demoSessionId,
            requestId: request.id,
            action: "DELIVERY_RESOLVED",
            entityType: "failed_delivery",
            entityId: String(failedDeliveryId),
            beforeState: {
              resolved: effectiveResolved,
              resolutionNote: existing?.resolution_note ?? null,
            },
            afterState: {
              resolved: true,
              resolutionNote: noteValue,
            },
          },
          env.MAX_AUDIT_LOG_PER_SESSION,
        );

        await client.query("COMMIT");

        const meta = asRecord(base.payload_meta);
        return {
          id: Number(base.id),
          channel: extractOptionalString(meta, "channel") ?? "unknown",
          errorCode: base.error_code,
          resolved: true,
          resolutionNote: noteValue,
          payloadMeta: buildPayloadMeta(base.payload_meta),
          createdAt: base.created_at.toISOString(),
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
