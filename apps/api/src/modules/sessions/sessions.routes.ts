import type { FastifyInstance } from "fastify";
import type { ZodTypeProvider } from "fastify-type-provider-zod";
import { z } from "zod";
import {
  badRequest,
  notFound,
  problemDetailsSchema,
} from "../../http/errors.js";
import { requirePgPool } from "../../http/plugins/db.plugin.js";
import {
  appendAuditLog,
  enforceDeltaInsertCap,
  lockDemoSession,
} from "../../http/plugins/demo-session.plugin.js";
import { decryptSessionKey, encryptSessionKey } from "../../http/session-key.js";
import {
  asRecord,
  extractOptionalString,
  paginatedResponseSchema,
  paginationQuerySchema,
} from "../shared/schemas.js";

const sessionContextDataSchema = z.object({
  step: z.string().optional(),
  selectedBrand: z.string().optional(),
  lastIntent: z.string().optional(),
});

const sessionItemSchema = z.object({
  sessionKey: z.string(),
  displayPhoneMasked: z.string(),
  effectiveLockUntil: z.string().nullable(),
  overrideKind: z.enum(["EXTEND", "RELEASE"]).nullable(),
  contextData: sessionContextDataSchema,
  updatedAt: z.string(),
});

const takeoverParamsSchema = z.object({
  sessionKey: z.string().min(1).max(512),
});

const takeoverBodySchema = z.object({
  action: z.enum(["extend_30m", "release"]),
});

function buildContextData(raw: unknown): z.output<typeof sessionContextDataSchema> {
  const rec = asRecord(raw);
  const out: z.output<typeof sessionContextDataSchema> = {};
  const step = extractOptionalString(rec, "step");
  const selectedBrand = extractOptionalString(rec, "selectedBrand");
  const lastIntent = extractOptionalString(rec, "lastIntent");
  if (step !== undefined) out.step = step;
  if (selectedBrand !== undefined) out.selectedBrand = selectedBrand;
  if (lastIntent !== undefined) out.lastIntent = lastIntent;
  return out;
}

export function resolveDisplayPhoneMasked(phoneNumber: string, contextRaw: unknown): string {
  const rec = asRecord(contextRaw);
  const explicit = extractOptionalString(rec, "displayPhoneMasked");
  if (explicit) {
    return explicit;
  }
  if (phoneNumber.includes("*") || phoneNumber.startsWith("conv:") || phoneNumber.startsWith("bsuid:")) {
    return phoneNumber;
  }
  return `${phoneNumber.slice(0, 2)}***${phoneNumber.slice(-3)}`;
}

export async function sessionsRoutes(fastify: FastifyInstance): Promise<void> {
  const app = fastify.withTypeProvider<ZodTypeProvider>();

  app.get(
    "/api/v1/sessions",
    {
      preHandler: [fastify.requireDemoSession],
      schema: {
        operationId: "listSessions",
        tags: ["Sessions"],
        summary: "List bot sessions overlaid with takeover lock overrides",
        querystring: paginationQuerySchema,
        response: {
          200: paginatedResponseSchema(sessionItemSchema),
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
      const { limit, offset } = request.query;

      const [totalRes, rowsRes] = await Promise.all([
        pool.query<{ total: number }>(
          "SELECT COUNT(*)::int AS total FROM refergo_bot.bot_sessions",
        ),
        pool.query<{
          phone_number: string;
          context_data: unknown;
          effective_lock_until: Date | null;
          override_kind: "EXTEND" | "RELEASE" | null;
          updated_at: Date;
        }>(
          `SELECT
             bs.phone_number,
             bs.context_data,
             CASE
               WHEN sto.override_kind = 'RELEASE' THEN NULL
               ELSE COALESCE(sto.human_takeover_until, bs.human_takeover_until)
             END AS effective_lock_until,
             sto.override_kind,
             COALESCE(sto.updated_at, bs.updated_at) AS updated_at
           FROM refergo_bot.bot_sessions bs
           LEFT JOIN refergo_ops.session_takeover_overrides sto
             ON sto.demo_session_id = $1 AND sto.phone_number = bs.phone_number
           ORDER BY COALESCE(sto.updated_at, bs.updated_at) DESC, bs.phone_number ASC
           LIMIT $2 OFFSET $3`,
          [demoSessionId, limit, offset],
        ),
      ]);

      return {
        items: rowsRes.rows.map((row) => ({
          sessionKey: encryptSessionKey(row.phone_number, env.SESSION_KEY_SECRET),
          displayPhoneMasked: resolveDisplayPhoneMasked(row.phone_number, row.context_data),
          effectiveLockUntil: row.effective_lock_until
            ? row.effective_lock_until.toISOString()
            : null,
          overrideKind: row.override_kind,
          contextData: buildContextData(row.context_data),
          updatedAt: row.updated_at.toISOString(),
        })),
        total: totalRes.rows[0]?.total ?? 0,
        limit,
        offset,
      };
    },
  );

  app.post(
    "/api/v1/sessions/:sessionKey/takeover",
    {
      preHandler: [fastify.requireDemoSession, fastify.rateLimit()],
      schema: {
        operationId: "updateSessionTakeover",
        tags: ["Sessions"],
        summary: "Extend a human takeover lock by 30m (GREATEST) or release it early",
        params: takeoverParamsSchema,
        body: takeoverBodySchema,
        response: {
          200: sessionItemSchema,
          400: problemDetailsSchema,
          401: problemDetailsSchema,
          403: problemDetailsSchema,
          404: problemDetailsSchema,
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

      let phoneNumber: string;
      try {
        phoneNumber = decryptSessionKey(
          request.params.sessionKey,
          env.SESSION_KEY_SECRET,
          env.SESSION_KEY_SECRET_PREVIOUS,
        );
      } catch {
        throw badRequest("Malformed or invalid sessionKey.");
      }

      const { action } = request.body;
      const client = await pool.connect();
      try {
        await client.query("BEGIN");
        await lockDemoSession(client, demoSessionId);

        const baseRes = await client.query<{
          phone_number: string;
          context_data: unknown;
          human_takeover_until: Date | null;
        }>(
          `SELECT phone_number, context_data, human_takeover_until
           FROM refergo_bot.bot_sessions
           WHERE phone_number = $1`,
          [phoneNumber],
        );
        const base = baseRes.rows[0];
        if (!base) {
          throw notFound("Target bot session was not found.");
        }

        const existingRes = await client.query<{
          override_kind: "EXTEND" | "RELEASE";
          human_takeover_until: Date | null;
        }>(
          `SELECT override_kind, human_takeover_until
           FROM refergo_ops.session_takeover_overrides
           WHERE demo_session_id = $1 AND phone_number = $2`,
          [demoSessionId, phoneNumber],
        );
        const existing = existingRes.rows[0];
        const beforeEffectiveLock: Date | null =
          existing?.override_kind === "RELEASE"
            ? null
            : (existing?.human_takeover_until ?? base.human_takeover_until);

        if (!existing) {
          await enforceDeltaInsertCap(client, demoSessionId, env.MAX_DELTAS_PER_SESSION);
        }

        let afterOverrideKind: "EXTEND" | "RELEASE";
        let afterEffectiveLock: Date | null;
        let updatedAt: Date;

        if (action === "extend_30m") {
          const upsertRes = await client.query<{
            human_takeover_until: Date;
            updated_at: Date;
          }>(
            `INSERT INTO refergo_ops.session_takeover_overrides
               (demo_session_id, phone_number, override_kind, human_takeover_until, released_at, updated_at)
             VALUES ($1, $2, 'EXTEND', GREATEST(COALESCE($3::timestamptz, NOW()), NOW() + INTERVAL '30 minutes'), NULL, NOW())
             ON CONFLICT (demo_session_id, phone_number)
             DO UPDATE SET
               override_kind = 'EXTEND',
               human_takeover_until = GREATEST(
                 COALESCE(
                   CASE
                     WHEN refergo_ops.session_takeover_overrides.override_kind = 'RELEASE' THEN NULL
                     ELSE refergo_ops.session_takeover_overrides.human_takeover_until
                   END,
                   NOW()
                 ),
                 NOW() + INTERVAL '30 minutes'
               ),
               released_at = NULL,
               updated_at = NOW()
             RETURNING human_takeover_until, updated_at`,
            [demoSessionId, phoneNumber, beforeEffectiveLock ? beforeEffectiveLock.toISOString() : null],
          );
          afterOverrideKind = "EXTEND";
          afterEffectiveLock = upsertRes.rows[0]?.human_takeover_until ?? null;
          updatedAt = upsertRes.rows[0]?.updated_at ?? new Date();
        } else {
          const upsertRes = await client.query<{ updated_at: Date }>(
            `INSERT INTO refergo_ops.session_takeover_overrides
               (demo_session_id, phone_number, override_kind, human_takeover_until, released_at, updated_at)
             VALUES ($1, $2, 'RELEASE', NULL, NOW(), NOW())
             ON CONFLICT (demo_session_id, phone_number)
             DO UPDATE SET
               override_kind = 'RELEASE',
               human_takeover_until = NULL,
               released_at = NOW(),
               updated_at = NOW()
             RETURNING updated_at`,
            [demoSessionId, phoneNumber],
          );
          afterOverrideKind = "RELEASE";
          afterEffectiveLock = null;
          updatedAt = upsertRes.rows[0]?.updated_at ?? new Date();
        }

        await appendAuditLog(
          client,
          {
            demoSessionId,
            requestId: request.id,
            action: action === "extend_30m" ? "TAKEOVER_EXTENDED" : "TAKEOVER_RELEASED",
            entityType: "session",
            entityId: phoneNumber,
            beforeState: {
              effectiveLockUntil: beforeEffectiveLock ? beforeEffectiveLock.toISOString() : null,
              overrideKind: existing?.override_kind ?? null,
            },
            afterState: {
              effectiveLockUntil: afterEffectiveLock ? afterEffectiveLock.toISOString() : null,
              overrideKind: afterOverrideKind,
            },
          },
          env.MAX_AUDIT_LOG_PER_SESSION,
        );

        await client.query("COMMIT");

        return {
          sessionKey: encryptSessionKey(base.phone_number, env.SESSION_KEY_SECRET),
          displayPhoneMasked: resolveDisplayPhoneMasked(base.phone_number, base.context_data),
          effectiveLockUntil: afterEffectiveLock ? afterEffectiveLock.toISOString() : null,
          overrideKind: afterOverrideKind,
          contextData: buildContextData(base.context_data),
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
