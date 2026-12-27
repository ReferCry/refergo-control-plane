import type { FastifyInstance } from "fastify";
import type { ZodTypeProvider } from "fastify-type-provider-zod";
import { z } from "zod";
import { problemDetailsSchema } from "../../http/errors.js";
import { requirePgPool } from "../../http/plugins/db.plugin.js";
import { AUDIT_ACTIONS, AUDIT_ENTITY_TYPES } from "../../http/plugins/demo-session.plugin.js";
import {
  asRecord,
  extractOptionalNumber,
  extractOptionalString,
  paginatedResponseSchema,
  paginationQuerySchema,
} from "../shared/schemas.js";

const auditStateSchema = z.object({
  status: z.string().optional(),
  resolved: z.boolean().optional(),
  effectiveLockUntil: z.string().nullable().optional(),
  overrideKind: z.enum(["EXTEND", "RELEASE"]).nullable().optional(),
  resolutionNote: z.string().nullable().optional(),
  rejectionReason: z.string().nullable().optional(),
  version: z.number().int().positive().optional(),
});

const auditLogItemSchema = z.object({
  id: z.number().int().positive(),
  requestId: z.string(),
  action: z.enum(AUDIT_ACTIONS),
  entityType: z.enum(AUDIT_ENTITY_TYPES),
  entityId: z.string(),
  beforeState: auditStateSchema.nullable(),
  afterState: auditStateSchema.nullable(),
  createdAt: z.string(),
});

function sanitizeAuditState(raw: unknown): z.output<typeof auditStateSchema> | null {
  if (raw === null || raw === undefined) {
    return null;
  }
  const rec = asRecord(raw);
  const out: z.output<typeof auditStateSchema> = {};
  const status = extractOptionalString(rec, "status");
  if (status !== undefined) out.status = status;
  if (typeof rec["resolved"] === "boolean") out.resolved = rec["resolved"];
  if (rec["effectiveLockUntil"] === null || typeof rec["effectiveLockUntil"] === "string") {
    out.effectiveLockUntil = rec["effectiveLockUntil"];
  }
  if (
    rec["overrideKind"] === null ||
    rec["overrideKind"] === "EXTEND" ||
    rec["overrideKind"] === "RELEASE"
  ) {
    out.overrideKind = rec["overrideKind"];
  }
  if (rec["resolutionNote"] === null || typeof rec["resolutionNote"] === "string") {
    out.resolutionNote = rec["resolutionNote"];
  }
  if (rec["rejectionReason"] === null || typeof rec["rejectionReason"] === "string") {
    out.rejectionReason = rec["rejectionReason"];
  }
  const version = extractOptionalNumber(rec, "version");
  if (version !== undefined && version > 0) out.version = Math.trunc(version);
  return out;
}

export async function auditLogRoutes(fastify: FastifyInstance): Promise<void> {
  const app = fastify.withTypeProvider<ZodTypeProvider>();

  app.get(
    "/api/v1/audit-log",
    {
      preHandler: [fastify.requireDemoSession],
      schema: {
        operationId: "listAuditLog",
        tags: ["Audit Log"],
        summary: "List caller-scoped append-only audit log entries",
        querystring: paginationQuerySchema,
        response: {
          200: paginatedResponseSchema(auditLogItemSchema),
          400: problemDetailsSchema,
          401: problemDetailsSchema,
          503: problemDetailsSchema,
        },
      },
    },
    async (request) => {
      const pool = requirePgPool(fastify);
      const demoSessionId = request.demoSessionId!;
      const { limit, offset } = request.query;

      const [totalRes, rowsRes] = await Promise.all([
        pool.query<{ total: number }>(
          "SELECT COUNT(*)::int AS total FROM refergo_ops.audit_log WHERE demo_session_id = $1",
          [demoSessionId],
        ),
        pool.query<{
          id: string;
          request_id: string;
          action: (typeof AUDIT_ACTIONS)[number];
          entity_type: (typeof AUDIT_ENTITY_TYPES)[number];
          entity_id: string;
          before_state: unknown;
          after_state: unknown;
          created_at: Date;
        }>(
          `SELECT id::text, request_id, action, entity_type, entity_id, before_state, after_state, created_at
           FROM refergo_ops.audit_log
           WHERE demo_session_id = $1
           ORDER BY id DESC
           LIMIT $2 OFFSET $3`,
          [demoSessionId, limit, offset],
        ),
      ]);

      return {
        items: rowsRes.rows.map((row) => ({
          id: Number(row.id),
          requestId: row.request_id,
          action: row.action,
          entityType: row.entity_type,
          entityId: row.entity_id,
          beforeState: sanitizeAuditState(row.before_state),
          afterState: sanitizeAuditState(row.after_state),
          createdAt: row.created_at.toISOString(),
        })),
        total: totalRes.rows[0]?.total ?? 0,
        limit,
        offset,
      };
    },
  );
}
