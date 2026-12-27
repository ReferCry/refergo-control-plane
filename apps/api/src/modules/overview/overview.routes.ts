import type { FastifyInstance } from "fastify";
import type { ZodTypeProvider } from "fastify-type-provider-zod";
import { z } from "zod";
import { problemDetailsSchema } from "../../http/errors.js";
import { requirePgPool } from "../../http/plugins/db.plugin.js";
import { asRecord, extractOptionalNumber, extractOptionalString } from "../shared/schemas.js";

const overviewResponseSchema = z.object({
  ordersCount: z.number().int().nonnegative(),
  activeTakeovers: z.number().int().nonnegative(),
  openEscalations: z.number().int().nonnegative(),
  unresolvedDeliveries: z.number().int().nonnegative(),
  latestSyncRun: z
    .object({
      id: z.number().int().positive(),
      status: z.string(),
      startedAt: z.string(),
      finishedAt: z.string().nullable(),
      addedCount: z.number().int().nonnegative(),
      updatedCount: z.number().int().nonnegative(),
      abortedReason: z.string().nullable(),
    })
    .nullable(),
  rateLimits: z.object({
    bucketDate: z.string(),
    metrics: z.object({
      aiTurns: z.number().int().nonnegative(),
      audioTurns: z.number().int().nonnegative(),
      realDniLookups: z.number().int().nonnegative(),
      waOutboundMsgs: z.number().int().nonnegative(),
    }),
  }),
});

export async function overviewRoutes(fastify: FastifyInstance): Promise<void> {
  const app = fastify.withTypeProvider<ZodTypeProvider>();

  app.get(
    "/api/v1/overview",
    {
      preHandler: [fastify.requireDemoSession],
      schema: {
        operationId: "getOverview",
        tags: ["Overview"],
        summary: "Aggregated operational KPIs for the caller sandbox session",
        response: {
          200: overviewResponseSchema,
          401: problemDetailsSchema,
          503: problemDetailsSchema,
        },
      },
    },
    async (request) => {
      const pool = requirePgPool(fastify);
      const demoSessionId = request.demoSessionId!;

      const [countsRes, syncRes, rateDateRes, rateRes] = await Promise.all([
        pool.query<{
          orders_count: number;
          active_takeovers: number;
          open_escalations: number;
          unresolved_deliveries: number;
        }>(
          `SELECT
             (SELECT COUNT(*)::int FROM refergo_bot.orders WHERE is_demo = TRUE) AS orders_count,
             (SELECT COUNT(*)::int
              FROM refergo_bot.bot_sessions bs
              LEFT JOIN refergo_ops.session_takeover_overrides sto
                ON sto.demo_session_id = $1 AND sto.phone_number = bs.phone_number
              WHERE (
                CASE
                  WHEN sto.override_kind = 'RELEASE' THEN NULL
                  ELSE COALESCE(sto.human_takeover_until, bs.human_takeover_until)
                END
              ) > NOW()
             ) AS active_takeovers,
             (SELECT COUNT(*)::int
              FROM refergo_bot.ai_escalations e
              LEFT JOIN refergo_ops.escalation_triage_overrides eto
                ON eto.demo_session_id = $1 AND eto.escalation_id = e.id
              WHERE COALESCE(eto.status, e.status) = 'OPEN'
             ) AS open_escalations,
             (SELECT COUNT(*)::int
              FROM refergo_bot.failed_deliveries fd
              LEFT JOIN refergo_ops.delivery_resolution_overrides dro
                ON dro.demo_session_id = $1 AND dro.failed_delivery_id = fd.id
              WHERE COALESCE(dro.resolved, fd.resolved) = FALSE
             ) AS unresolved_deliveries`,
          [demoSessionId],
        ),
        pool.query<{
          id: string;
          status: string;
          started_at: Date;
          finished_at: Date | null;
          inserted_count: number;
          updated_count: number;
          diff_summary: unknown;
          error_message: string | null;
        }>(
          `SELECT id::text, status, started_at, finished_at, inserted_count, updated_count, diff_summary, error_message
           FROM refergo_bot.agency_sync_runs
           ORDER BY started_at DESC, id DESC
           LIMIT 1`,
        ),
        pool.query<{ bucket_date: string }>(
          "SELECT ((NOW() AT TIME ZONE 'America/Lima')::date)::text AS bucket_date",
        ),
        pool.query<{ metric: string; total_count: number }>(
          `SELECT metric, COALESCE(SUM(count), 0)::int AS total_count
           FROM refergo_bot.rate_limits
           WHERE bucket_date = (NOW() AT TIME ZONE 'America/Lima')::date
           GROUP BY metric`,
        ),
      ]);

      const counts = countsRes.rows[0];
      const syncRow = syncRes.rows[0];
      const bucketDate = rateDateRes.rows[0]?.bucket_date ?? "";

      const metricMap = new Map<string, number>();
      for (const r of rateRes.rows) {
        metricMap.set(r.metric, r.total_count);
      }

      let latestSyncRun: z.output<typeof overviewResponseSchema>["latestSyncRun"] = null;
      if (syncRow) {
        const diff = asRecord(syncRow.diff_summary);
        const abortedReason =
          extractOptionalString(diff, "abortReason") ??
          extractOptionalString(diff, "abortedReason") ??
          syncRow.error_message ??
          null;
        latestSyncRun = {
          id: Number(syncRow.id),
          status: syncRow.status,
          startedAt: syncRow.started_at.toISOString(),
          finishedAt: syncRow.finished_at ? syncRow.finished_at.toISOString() : null,
          addedCount: extractOptionalNumber(diff, "addedCount") ?? syncRow.inserted_count,
          updatedCount: extractOptionalNumber(diff, "updatedCount") ?? syncRow.updated_count,
          abortedReason,
        };
      }

      return {
        ordersCount: counts?.orders_count ?? 0,
        activeTakeovers: counts?.active_takeovers ?? 0,
        openEscalations: counts?.open_escalations ?? 0,
        unresolvedDeliveries: counts?.unresolved_deliveries ?? 0,
        latestSyncRun,
        rateLimits: {
          bucketDate,
          metrics: {
            aiTurns: metricMap.get("ai_turns") ?? 0,
            audioTurns: metricMap.get("audio_turns") ?? 0,
            realDniLookups: metricMap.get("real_dni_lookups") ?? 0,
            waOutboundMsgs: metricMap.get("wa_outbound_msgs") ?? 0,
          },
        },
      };
    },
  );
}
