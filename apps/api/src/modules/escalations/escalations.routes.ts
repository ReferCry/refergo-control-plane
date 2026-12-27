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
import { encryptSessionKey } from "../../http/session-key.js";
import {
  asRecord,
  extractOptionalString,
  noteSchema,
  paginatedResponseSchema,
  paginationQuerySchema,
  parsePositiveIntId,
  positiveIntIdParamsSchema,
} from "../shared/schemas.js";

const escalationStatusSchema = z.enum(["OPEN", "HANDLED", "DISMISSED"]);

const escalationLeadProfileSchema = z.object({
  intent: z.string().optional(),
  brand: z.string().optional(),
  district: z.string().optional(),
  packageTier: z.string().optional(),
});

const escalationItemSchema = z.object({
  id: z.number().int().positive(),
  sessionKey: z.string(),
  category: z.string(),
  status: escalationStatusSchema,
  customerMessage: z.string(),
  leadProfile: escalationLeadProfileSchema,
  resolutionNote: z.string().nullable(),
  createdAt: z.string(),
  updatedAt: z.string(),
});

const listEscalationsQuerySchema = paginationQuerySchema.extend({
  status: escalationStatusSchema.optional(),
  category: z.string().trim().min(1).max(40).optional(),
});

const patchEscalationBodySchema = z.object({
  status: z.enum(["HANDLED", "DISMISSED"]),
  resolutionNote: noteSchema.optional(),
});

function buildLeadProfile(raw: unknown): z.output<typeof escalationLeadProfileSchema> {
  const rec = asRecord(raw);
  const out: z.output<typeof escalationLeadProfileSchema> = {};
  const intent = extractOptionalString(rec, "intent");
  const brand = extractOptionalString(rec, "brand");
  const district = extractOptionalString(rec, "district");
  const packageTier = extractOptionalString(rec, "packageTier");
  if (intent !== undefined) out.intent = intent;
  if (brand !== undefined) out.brand = brand;
  if (district !== undefined) out.district = district;
  if (packageTier !== undefined) out.packageTier = packageTier;
  return out;
}

export async function escalationsRoutes(fastify: FastifyInstance): Promise<void> {
  const app = fastify.withTypeProvider<ZodTypeProvider>();

  app.get(
    "/api/v1/escalations",
    {
      preHandler: [fastify.requireDemoSession],
      schema: {
        operationId: "listEscalations",
        tags: ["Escalations"],
        summary: "List AI advisor escalations overlaid with session triage overrides",
        querystring: listEscalationsQuerySchema,
        response: {
          200: paginatedResponseSchema(escalationItemSchema),
          400: problemDetailsSchema,
          401: problemDetailsSchema,
          503: problemDetailsSchema,
        },
      },
    },
    async (request) => {
      const pool = requirePgPool(fastify);
      const demoSessionId = request.demoSessionId!;
      const env = fastify.appEnv;
      const { status, category, limit, offset } = request.query;

      const conditions: string[] = [];
      const params: unknown[] = [demoSessionId];

      if (status !== undefined) {
        params.push(status);
        conditions.push(`COALESCE(eto.status, e.status) = $${params.length}`);
      }
      if (category !== undefined) {
        params.push(category);
        conditions.push(`e.category = $${params.length}`);
      }
      const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(" AND ")}` : "";

      const totalRes = await pool.query<{ total: number }>(
        `SELECT COUNT(*)::int AS total
         FROM refergo_bot.ai_escalations e
         LEFT JOIN refergo_ops.escalation_triage_overrides eto
           ON eto.demo_session_id = $1 AND eto.escalation_id = e.id
         ${whereClause}`,
        params,
      );

      const listParams = [...params, limit, offset];
      const rowsRes = await pool.query<{
        id: string;
        phone_number: string;
        category: string;
        effective_status: "OPEN" | "HANDLED" | "DISMISSED";
        customer_message: string;
        lead_profile: unknown;
        resolution_note: string | null;
        created_at: Date;
        updated_at: Date;
      }>(
        `SELECT
           e.id::text,
           e.phone_number,
           e.category,
           COALESCE(eto.status, e.status) AS effective_status,
           e.customer_message,
           e.lead_profile,
           eto.resolution_note,
           e.created_at,
           COALESCE(eto.updated_at, e.created_at) AS updated_at
         FROM refergo_bot.ai_escalations e
         LEFT JOIN refergo_ops.escalation_triage_overrides eto
           ON eto.demo_session_id = $1 AND eto.escalation_id = e.id
         ${whereClause}
         ORDER BY e.created_at DESC, e.id DESC
         LIMIT $${listParams.length - 1} OFFSET $${listParams.length}`,
        listParams,
      );

      return {
        items: rowsRes.rows.map((row) => ({
          id: Number(row.id),
          sessionKey: encryptSessionKey(row.phone_number, env.SESSION_KEY_SECRET),
          category: row.category,
          status: row.effective_status,
          customerMessage: row.customer_message,
          leadProfile: buildLeadProfile(row.lead_profile),
          resolutionNote: row.resolution_note,
          createdAt: row.created_at.toISOString(),
          updatedAt: row.updated_at.toISOString(),
        })),
        total: totalRes.rows[0]?.total ?? 0,
        limit,
        offset,
      };
    },
  );

  app.patch(
    "/api/v1/escalations/:id",
    {
      preHandler: [fastify.requireDemoSession, fastify.rateLimit()],
      schema: {
        operationId: "triageEscalation",
        tags: ["Escalations"],
        summary: "Transition an OPEN escalation to HANDLED or DISMISSED",
        params: positiveIntIdParamsSchema,
        body: patchEscalationBodySchema,
        response: {
          200: escalationItemSchema,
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
      const escalationId = parsePositiveIntId(request.params.id);
      const { status: nextStatus, resolutionNote } = request.body;
      const noteValue = resolutionNote ?? null;

      const client = await pool.connect();
      try {
        await client.query("BEGIN");
        await lockDemoSession(client, demoSessionId);

        const baseRes = await client.query<{
          id: string;
          phone_number: string;
          category: string;
          status: "OPEN" | "HANDLED" | "DISMISSED";
          customer_message: string;
          lead_profile: unknown;
          created_at: Date;
        }>(
          `SELECT id::text, phone_number, category, status, customer_message, lead_profile, created_at
           FROM refergo_bot.ai_escalations
           WHERE id = $1`,
          [escalationId],
        );
        const base = baseRes.rows[0];
        if (!base) {
          throw notFound(`Escalation ${escalationId} was not found.`);
        }

        const existingRes = await client.query<{
          status: "OPEN" | "HANDLED" | "DISMISSED";
          resolution_note: string | null;
        }>(
          `SELECT status, resolution_note
           FROM refergo_ops.escalation_triage_overrides
           WHERE demo_session_id = $1 AND escalation_id = $2`,
          [demoSessionId, escalationId],
        );
        const existing = existingRes.rows[0];
        const effectiveStatus = existing?.status ?? base.status;
        if (effectiveStatus !== "OPEN") {
          throw conflict(`Escalation ${escalationId} is already ${effectiveStatus}.`);
        }

        if (!existing) {
          await enforceDeltaInsertCap(client, demoSessionId, env.MAX_DELTAS_PER_SESSION);
        }

        const upsertRes = await client.query<{ updated_at: Date }>(
          `INSERT INTO refergo_ops.escalation_triage_overrides
             (demo_session_id, escalation_id, status, resolution_note, updated_at)
           VALUES ($1, $2, $3, $4, NOW())
           ON CONFLICT (demo_session_id, escalation_id)
           DO UPDATE SET
             status = EXCLUDED.status,
             resolution_note = EXCLUDED.resolution_note,
             updated_at = NOW()
           RETURNING updated_at`,
          [demoSessionId, escalationId, nextStatus, noteValue],
        );
        const updatedAt = upsertRes.rows[0]?.updated_at ?? new Date();

        await appendAuditLog(
          client,
          {
            demoSessionId,
            requestId: request.id,
            action: "ESCALATION_TRIAGED",
            entityType: "escalation",
            entityId: String(escalationId),
            beforeState: {
              status: effectiveStatus,
              resolutionNote: existing?.resolution_note ?? null,
            },
            afterState: {
              status: nextStatus,
              resolutionNote: noteValue,
            },
          },
          env.MAX_AUDIT_LOG_PER_SESSION,
        );

        await client.query("COMMIT");

        return {
          id: Number(base.id),
          sessionKey: encryptSessionKey(base.phone_number, env.SESSION_KEY_SECRET),
          category: base.category,
          status: nextStatus,
          customerMessage: base.customer_message,
          leadProfile: buildLeadProfile(base.lead_profile),
          resolutionNote: noteValue,
          createdAt: base.created_at.toISOString(),
          updatedAt: updatedAt.toISOString(),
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
