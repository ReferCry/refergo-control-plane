import type { FastifyInstance } from "fastify";
import type { ZodTypeProvider } from "fastify-type-provider-zod";
import { z } from "zod";
import { problemDetailsSchema } from "../../http/errors.js";
import { requirePgPool } from "../../http/plugins/db.plugin.js";
import { paginatedResponseSchema, paginationQuerySchema } from "../shared/schemas.js";

const orderItemSchema = z.object({
  id: z.number().int().positive(),
  agencyId: z.number().int().positive(),
  agencyName: z.string(),
  agencyBrand: z.string(),
  externalCode: z.string().nullable(),
  status: z.string(),
  dni: z.string(),
  customerPhoneMasked: z.string(),
  recipientPhoneMasked: z.string(),
  totalPen: z.number().nullable(),
  createdAt: z.string(),
});

export function maskPhoneValue(raw: string): string {
  if (raw.includes("*") || raw.startsWith("conv:") || raw.startsWith("bsuid:")) {
    return raw;
  }
  const digits = raw.replace(/\D/g, "");
  if (digits.length <= 4) {
    return "***";
  }
  return `${digits.slice(0, 1)}***${digits.slice(-4)}`;
}

export async function ordersRoutes(fastify: FastifyInstance): Promise<void> {
  const app = fastify.withTypeProvider<ZodTypeProvider>();

  app.get(
    "/api/v1/orders",
    {
      preHandler: [fastify.requireDemoSession],
      schema: {
        operationId: "listOrders",
        tags: ["Orders"],
        summary: "List synthetic demo orders (excludes raw_payload)",
        querystring: paginationQuerySchema,
        response: {
          200: paginatedResponseSchema(orderItemSchema),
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
          "SELECT COUNT(*)::int AS total FROM refergo_bot.orders WHERE is_demo = TRUE",
        ),
        pool.query<{
          id: string;
          agency_id: number;
          agency_name: string;
          agency_brand: string;
          external_code: string | null;
          status: string;
          dni: string;
          customer_phone: string;
          recipient_phone: string;
          total_pen_raw: string | null;
          created_at: Date;
        }>(
          `SELECT
             o.id::text,
             o.agency_id,
             a.name AS agency_name,
             a.brand AS agency_brand,
             a.external_code,
             o.status,
             btrim(o.dni) AS dni,
             o.customer_phone,
             o.recipient_phone,
             o.raw_payload->>'total_pen' AS total_pen_raw,
             o.created_at
           FROM refergo_bot.orders o
           JOIN refergo_bot.agencies a ON a.id = o.agency_id
           WHERE o.is_demo = TRUE
           ORDER BY o.created_at DESC, o.id DESC
           LIMIT $1 OFFSET $2`,
          [limit, offset],
        ),
      ]);

      return {
        items: rowsRes.rows.map((row) => {
          const parsedTotal = row.total_pen_raw !== null ? Number(row.total_pen_raw) : NaN;
          return {
            id: Number(row.id),
            agencyId: row.agency_id,
            agencyName: row.agency_name,
            agencyBrand: row.agency_brand,
            externalCode: row.external_code,
            status: row.status,
            dni: row.dni,
            customerPhoneMasked: maskPhoneValue(row.customer_phone),
            recipientPhoneMasked: maskPhoneValue(row.recipient_phone),
            totalPen: Number.isFinite(parsedTotal) ? parsedTotal : null,
            createdAt: row.created_at.toISOString(),
          };
        }),
        total: totalRes.rows[0]?.total ?? 0,
        limit,
        offset,
      };
    },
  );
}
