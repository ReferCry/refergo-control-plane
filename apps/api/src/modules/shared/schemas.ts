import { z } from "zod";
import { badRequest } from "../../http/errors.js";

export const paginationQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(50),
  offset: z.coerce.number().int().min(0).default(0),
});

export const positiveIntIdParamsSchema = z.object({
  id: z.string().regex(/^[1-9]\d*$/, "id must be a positive integer"),
});

export function parsePositiveIntId(raw: string): number {
  const num = Number(raw);
  if (!Number.isSafeInteger(num) || num <= 0) {
    throw badRequest("id must be a positive integer.");
  }
  return num;
}

export const noteSchema = z.string().max(500);

export function paginatedResponseSchema<T extends z.ZodType>(itemSchema: T) {
  return z.object({
    items: z.array(itemSchema),
    total: z.number().int().nonnegative(),
    limit: z.number().int().positive(),
    offset: z.number().int().nonnegative(),
  });
}

export function extractOptionalString(
  obj: Record<string, unknown> | null | undefined,
  key: string,
): string | undefined {
  const val = obj?.[key];
  return typeof val === "string" ? val : undefined;
}

export function extractOptionalNumber(
  obj: Record<string, unknown> | null | undefined,
  key: string,
): number | undefined {
  const val = obj?.[key];
  return typeof val === "number" && Number.isFinite(val) ? val : undefined;
}

export function asRecord(value: unknown): Record<string, unknown> {
  if (value && typeof value === "object" && !Array.isArray(value)) {
    return value as Record<string, unknown>;
  }
  return {};
}
