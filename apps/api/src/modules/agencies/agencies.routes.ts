import type { FastifyInstance } from "fastify";
import type { ZodTypeProvider } from "fastify-type-provider-zod";
import { z } from "zod";
import { badRequest, problemDetailsSchema } from "../../http/errors.js";
import { requirePgPool } from "../../http/plugins/db.plugin.js";
import {
  asRecord,
  extractOptionalNumber,
  extractOptionalString,
  paginatedResponseSchema,
  paginationQuerySchema,
} from "../shared/schemas.js";

const ACCENT_SRC = "áéíóúüñÁÉÍÓÚÜÑ";
const ACCENT_DST = "aeiouunaeiouun";

const queryBooleanSchema = z
  .enum(["true", "false"])
  .transform((v) => v === "true")
  .optional();

const listAgenciesQuerySchema = paginationQuerySchema.extend({
  q: z.string().trim().max(120).optional(),
  brand: z.enum(["shalom", "olva"]).optional(),
  lat: z.coerce.number().min(-90).max(90).optional(),
  lng: z.coerce.number().min(-180).max(180).optional(),
  missingCoords: queryBooleanSchema,
  needsReview: queryBooleanSchema,
  includeInactive: queryBooleanSchema,
});

const agencyItemSchema = z.object({
  id: z.number().int().positive(),
  brand: z.string(),
  externalCode: z.string().nullable(),
  name: z.string(),
  department: z.string(),
  province: z.string(),
  district: z.string(),
  address: z.string(),
  reference: z.string(),
  lat: z.number().nullable(),
  lng: z.number().nullable(),
  active: z.boolean(),
  needsReview: z.boolean(),
  distanceKm: z.number().nullable(),
});

const syncDiffSummarySchema = z.object({
  fetchedCount: z.number().int().nonnegative().optional(),
  addedCount: z.number().int().nonnegative().optional(),
  updatedCount: z.number().int().nonnegative().optional(),
  missingStreakCount: z.number().int().nonnegative().optional(),
  abortReason: z.string().optional(),
});

const agencySyncRunItemSchema = z.object({
  id: z.number().int().positive(),
  status: z.string(),
  startedAt: z.string(),
  finishedAt: z.string().nullable(),
  diffSummary: syncDiffSummarySchema,
});

export function escapeLikePattern(raw: string): string {
  return raw.replace(/\\/g, "\\\\").replace(/%/g, "\\%").replace(/_/g, "\\_");
}

function buildDiffSummary(raw: unknown): z.output<typeof syncDiffSummarySchema> {
  const rec = asRecord(raw);
  const out: z.output<typeof syncDiffSummarySchema> = {};
  const fetchedCount = extractOptionalNumber(rec, "fetchedCount");
  const addedCount = extractOptionalNumber(rec, "addedCount");
  const updatedCount = extractOptionalNumber(rec, "updatedCount");
  const missingStreakCount = extractOptionalNumber(rec, "missingStreakCount");
  const abortReason =
    extractOptionalString(rec, "abortReason") ?? extractOptionalString(rec, "abortedReason");
  if (fetchedCount !== undefined) out.fetchedCount = Math.trunc(fetchedCount);
  if (addedCount !== undefined) out.addedCount = Math.trunc(addedCount);
  if (updatedCount !== undefined) out.updatedCount = Math.trunc(updatedCount);
  if (missingStreakCount !== undefined) out.missingStreakCount = Math.trunc(missingStreakCount);
  if (abortReason !== undefined) out.abortReason = abortReason;
  return out;
}

export async function agenciesRoutes(fastify: FastifyInstance): Promise<void> {
  const app = fastify.withTypeProvider<ZodTypeProvider>();

  app.get(
    "/api/v1/agencies",
    {
      preHandler: [fastify.requireDemoSession],
      schema: {
        operationId: "listAgencies",
        tags: ["Agencies"],
        summary: "Search courier agencies with accent-insensitive matching and SQL Haversine",
        querystring: listAgenciesQuerySchema,
        response: {
          200: paginatedResponseSchema(agencyItemSchema),
          400: problemDetailsSchema,
          401: problemDetailsSchema,
          503: problemDetailsSchema,
        },
      },
    },
    async (request) => {
      const pool = requirePgPool(fastify);

      const {
        q,
        brand,
        lat,
        lng,
        missingCoords,
        needsReview,
        includeInactive,
        limit,
        offset,
      } = request.query;

      const hasLat = lat !== undefined;
      const hasLng = lng !== undefined;
      if (hasLat !== hasLng) {
        throw badRequest("Both lat and lng query parameters must be provided together.");
      }

      const conditions: string[] = [];
      const whereParams: unknown[] = [];

      const shouldIncludeInactive = includeInactive === true || needsReview === true;
      if (!shouldIncludeInactive) {
        conditions.push("a.active = TRUE");
      }

      if (brand !== undefined) {
        whereParams.push(brand);
        conditions.push(`a.brand = $${whereParams.length}`);
      }

      if (missingCoords === true) {
        conditions.push("(a.lat IS NULL OR a.lng IS NULL)");
      } else if (missingCoords === false) {
        conditions.push("(a.lat IS NOT NULL AND a.lng IS NOT NULL)");
      }

      if (needsReview !== undefined) {
        whereParams.push(needsReview);
        conditions.push(`a.needs_review = $${whereParams.length}`);
      }

      if (q && q.length > 0) {
        whereParams.push(`%${escapeLikePattern(q)}%`);
        const pIdx = whereParams.length;
        const normalizedNeedle = `TRANSLATE(LOWER($${pIdx}), '${ACCENT_SRC}', '${ACCENT_DST}')`;
        const fields = [
          "a.name",
          "a.district",
          "a.province",
          "a.department",
          "a.address",
          "COALESCE(a.external_code, '')",
        ];
        const orClauses = fields.map(
          (col) => `TRANSLATE(LOWER(${col}), '${ACCENT_SRC}', '${ACCENT_DST}') LIKE ${normalizedNeedle} ESCAPE '\\'`,
        );
        conditions.push(`(${orClauses.join(" OR ")})`);
      }

      const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(" AND ")}` : "";

      const totalRes = await pool.query<{ total: number }>(
        `SELECT COUNT(*)::int AS total FROM refergo_bot.agencies a ${whereClause}`,
        whereParams,
      );

      const listParams = [...whereParams];
      let distanceExpr = "NULL::double precision";
      let orderClause = "ORDER BY a.name ASC, a.id ASC";

      if (hasLat && hasLng) {
        listParams.push(lat, lng);
        const latIdx = listParams.length - 1;
        const lngIdx = listParams.length;
        distanceExpr = `CASE
          WHEN a.lat IS NULL OR a.lng IS NULL THEN NULL
          ELSE 6371.0 * ACOS(
            LEAST(1.0, GREATEST(-1.0,
              COS(RADIANS($${latIdx})) * COS(RADIANS(a.lat)) * COS(RADIANS(a.lng) - RADIANS($${lngIdx})) +
              SIN(RADIANS($${latIdx})) * SIN(RADIANS(a.lat))
            ))
          )
        END`;
        orderClause = "ORDER BY distance_km ASC NULLS LAST, a.id ASC";
      }

      listParams.push(limit, offset);
      const limitIdx = listParams.length - 1;
      const offsetIdx = listParams.length;

      const rowsRes = await pool.query<{
        id: number;
        brand: string;
        external_code: string | null;
        name: string;
        department: string;
        province: string;
        district: string;
        address: string;
        reference: string;
        lat: number | null;
        lng: number | null;
        active: boolean;
        needs_review: boolean;
        distance_km: number | null;
      }>(
        `SELECT
           a.id,
           a.brand,
           a.external_code,
           a.name,
           a.department,
           a.province,
           a.district,
           a.address,
           a.reference,
           a.lat,
           a.lng,
           a.active,
           a.needs_review,
           ${distanceExpr} AS distance_km
         FROM refergo_bot.agencies a
         ${whereClause}
         ${orderClause}
         LIMIT $${limitIdx} OFFSET $${offsetIdx}`,
        listParams,
      );

      return {
        items: rowsRes.rows.map((row) => ({
          id: row.id,
          brand: row.brand,
          externalCode: row.external_code,
          name: row.name,
          department: row.department,
          province: row.province,
          district: row.district,
          address: row.address,
          reference: row.reference,
          lat: row.lat,
          lng: row.lng,
          active: row.active,
          needsReview: row.needs_review,
          distanceKm: row.distance_km === null ? null : Math.round(row.distance_km * 100) / 100,
        })),
        total: totalRes.rows[0]?.total ?? 0,
        limit,
        offset,
      };
    },
  );

  app.get(
    "/api/v1/agency-sync-runs",
    {
      preHandler: [fastify.requireDemoSession],
      schema: {
        operationId: "listAgencySyncRuns",
        tags: ["Agencies"],
        summary: "List historical agency sync runs including aborted circuit-breaker diffs",
        querystring: paginationQuerySchema,
        response: {
          200: paginatedResponseSchema(agencySyncRunItemSchema),
          400: problemDetailsSchema,
          401: problemDetailsSchema,
          503: problemDetailsSchema,
        },
      },
    },
    async (request) => {
      const pool = requirePgPool(fastify);
      const { limit, offset } = request.query;

      const [totalRes, rowsRes] = await Promise.all([
        pool.query<{ total: number }>(
          "SELECT COUNT(*)::int AS total FROM refergo_bot.agency_sync_runs",
        ),
        pool.query<{
          id: string;
          status: string;
          started_at: Date;
          finished_at: Date | null;
          diff_summary: unknown;
        }>(
          `SELECT id::text, status, started_at, finished_at, diff_summary
           FROM refergo_bot.agency_sync_runs
           ORDER BY started_at DESC, id DESC
           LIMIT $1 OFFSET $2`,
          [limit, offset],
        ),
      ]);

      return {
        items: rowsRes.rows.map((row) => ({
          id: Number(row.id),
          status: row.status,
          startedAt: row.started_at.toISOString(),
          finishedAt: row.finished_at ? row.finished_at.toISOString() : null,
          diffSummary: buildDiffSummary(row.diff_summary),
        })),
        total: totalRes.rows[0]?.total ?? 0,
        limit,
        offset,
      };
    },
  );
}
