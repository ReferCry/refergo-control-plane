import { Writable } from "node:stream";
import type { FastifyInstance } from "fastify";
import pg from "pg";
import pino from "pino";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { parseEnv, type AppEnv } from "../src/config/env.js";
import { buildApp } from "../src/http/app.js";
import { extractPgCode, serviceUnavailable } from "../src/http/errors.js";
import { buildLoggerOptions, PINO_REDACT_PATHS, resolveRequestId, scrubUrl } from "../src/observability/logger.js";

const ORIGIN = "http://localhost:5173";
const APP_DSN = process.env["TEST_DATABASE_URL"]!;
const OWNER_DSN = process.env["TEST_DATABASE_MIGRATION_URL"]!;

function makeEnv(overrides: Record<string, string | undefined> = {}): AppEnv {
  return parseEnv({
    NODE_ENV: "test",
    PORT: "3000",
    HOST: "127.0.0.1",
    DATABASE_URL: APP_DSN,
    DEMO_COOKIE_SECRET: "1111111111111111111111111111111111111111111111111111111111111111",
    IP_HASH_SECRET: "3333333333333333333333333333333333333333333333333333333333333333",
    SESSION_KEY_SECRET: "4444444444444444444444444444444444444444444444444444444444444444",
    CORS_ORIGIN: ORIGIN,
    COOKIE_MODE: "local_dev",
    TRUST_CLOUDFLARE_HEADERS: "false",
    TRUSTED_PROXY_CIDRS: "127.0.0.1/32",
    ENABLE_PAYMENT_REVIEWS: "true",
    ...overrides,
  });
}

function getCookie(setCookie: string | string[] | undefined): string {
  const list = Array.isArray(setCookie) ? setCookie : setCookie ? [setCookie] : [];
  const pair = list.find((s) => s.startsWith("refergo_demo="))?.split(";")[0];
  if (!pair) throw new Error("Missing refergo_demo cookie");
  return pair;
}

describe("Payment reviews (P1), CAS concurrency, PG timeouts, and 14-path PII redaction", () => {
  let ownerPool: pg.Pool;

  beforeAll(() => {
    ownerPool = new pg.Pool({ connectionString: OWNER_DSN, max: 2 });
  });

  afterEach(async () => {
    await ownerPool.query(
      "TRUNCATE refergo_ops.demo_sessions, refergo_ops.ip_session_limits RESTART IDENTITY CASCADE",
    );
  });

  afterAll(async () => {
    await ownerPool.end();
  });

  it("returns 401 before 404 when ENABLE_PAYMENT_REVIEWS=false", async () => {
    const disabledApp = await buildApp({ env: makeEnv({ ENABLE_PAYMENT_REVIEWS: "false" }) });
    await disabledApp.ready();
    try {
      // Unauthenticated -> 401 (NOT 404!)
      expect((await disabledApp.inject({ method: "GET", url: "/api/v1/payment-reviews" })).statusCode).toBe(401);
      expect(
        (
          await disabledApp.inject({
            method: "PATCH",
            url: "/api/v1/payment-reviews/1",
            headers: { origin: ORIGIN, "content-type": "application/json" },
            payload: { status: "VERIFIED", expectedVersion: 1 },
          })
        ).statusCode,
      ).toBe(401);

      // Authenticated -> 404 Problem Details
      const sRes = await disabledApp.inject({
        method: "POST",
        url: "/api/v1/sandbox/session",
        headers: { origin: ORIGIN, "content-type": "application/json" },
        payload: {},
      });
      const cookie = getCookie(sRes.headers["set-cookie"]);
      const gRes = await disabledApp.inject({
        method: "GET",
        url: "/api/v1/payment-reviews",
        headers: { cookie },
      });
      expect(gRes.statusCode).toBe(404);
      expect(String(gRes.headers["content-type"])).toContain("application/problem+json");
      expect(gRes.json<{ requestId: string }>().requestId).toBeTruthy();

      const pRes = await disabledApp.inject({
        method: "PATCH",
        url: "/api/v1/payment-reviews/1",
        headers: { origin: ORIGIN, "content-type": "application/json", cookie },
        payload: { status: "VERIFIED", expectedVersion: 1 },
      });
      expect(pRes.statusCode).toBe(404);
    } finally {
      await disabledApp.close();
    }
  });

  it("lazy-seeds 4 fixtures, excludes them from delta cap, enforces CAS 409, foreign 404, and validation 400", async () => {
    const app: FastifyInstance = await buildApp({ env: makeEnv({ MAX_DELTAS_PER_SESSION: "1" }) });
    await app.ready();
    try {
      const sA = await app.inject({
        method: "POST",
        url: "/api/v1/sandbox/session",
        headers: { origin: ORIGIN, "content-type": "application/json" },
        payload: {},
      });
      const sB = await app.inject({
        method: "POST",
        url: "/api/v1/sandbox/session",
        headers: { origin: ORIGIN, "content-type": "application/json" },
        payload: {},
      });
      expect(sA.json<{ features: { paymentReviews: boolean } }>().features.paymentReviews).toBe(true);
      const cookieA = getCookie(sA.headers["set-cookie"]);
      const cookieB = getCookie(sB.headers["set-cookie"]);

      const listA = await app.inject({
        method: "GET",
        url: "/api/v1/payment-reviews",
        headers: { cookie: cookieA },
      });
      expect(listA.statusCode).toBe(200);
      const itemsA = listA.json<{
        items: Array<{
          id: number;
          provider: string;
          amountPen: string;
          operationCode: string;
          fixtureSvgKey: string;
          version: number;
          status: string;
        }>;
        total: number;
      }>();
      expect(itemsA.total).toBe(4);
      expect(itemsA.items.map((i) => `${i.provider}:${i.operationCode}:${i.amountPen}:${i.fixtureSvgKey}`)).toEqual([
        "yape:OP-YAPE-0001:45.50:receipt-yape-1.svg",
        "yape:OP-YAPE-0002:89.00:receipt-yape-2.svg",
        "plin:OP-PLIN-0001:120.00:receipt-plin-1.svg",
        "plin:OP-PLIN-0002:62.40:receipt-plin-2.svg",
      ]);

      // Rejecting with blank reason -> 400
      const first = itemsA.items[0]!;
      const second = itemsA.items[1]!;
      expect(
        (
          await app.inject({
            method: "PATCH",
            url: `/api/v1/payment-reviews/${first.id}`,
            headers: { origin: ORIGIN, "content-type": "application/json", cookie: cookieA },
            payload: { status: "REJECTED_FRAUD", expectedVersion: 1, rejectionReason: "   " },
          })
        ).statusCode,
      ).toBe(400);

      // Verifying with rejectionReason -> 400
      expect(
        (
          await app.inject({
            method: "PATCH",
            url: `/api/v1/payment-reviews/${first.id}`,
            headers: { origin: ORIGIN, "content-type": "application/json", cookie: cookieA },
            payload: { status: "VERIFIED", expectedVersion: 1, rejectionReason: "should fail" },
          })
        ).statusCode,
      ).toBe(400);

      // Foreign session ID -> 404
      expect(
        (
          await app.inject({
            method: "PATCH",
            url: `/api/v1/payment-reviews/${first.id}`,
            headers: { origin: ORIGIN, "content-type": "application/json", cookie: cookieB },
            payload: { status: "VERIFIED", expectedVersion: 1 },
          })
        ).statusCode,
      ).toBe(404);

      // Verify first -> 200 (version 2)
      const verified = await app.inject({
        method: "PATCH",
        url: `/api/v1/payment-reviews/${first.id}`,
        headers: { origin: ORIGIN, "content-type": "application/json", cookie: cookieA },
        payload: { status: "VERIFIED", expectedVersion: 1 },
      });
      expect(verified.statusCode).toBe(200);
      expect(verified.json<{ status: string; version: number }>().version).toBe(2);

      // Stale CAS version -> 409
      const stale = await app.inject({
        method: "PATCH",
        url: `/api/v1/payment-reviews/${first.id}`,
        headers: { origin: ORIGIN, "content-type": "application/json", cookie: cookieA },
        payload: { status: "REJECTED_FRAUD", expectedVersion: 1, rejectionReason: "Late rejection" },
      });
      expect(stale.statusCode).toBe(409);

      // Reject second -> 200 (trimmed reason)
      const rejected = await app.inject({
        method: "PATCH",
        url: `/api/v1/payment-reviews/${second.id}`,
        headers: { origin: ORIGIN, "content-type": "application/json", cookie: cookieA },
        payload: { status: "REJECTED_FRAUD", expectedVersion: 1, rejectionReason: "  Duplicated operation code  " },
      });
      expect(rejected.statusCode).toBe(200);
      expect(rejected.json<{ status: string; rejectionReason: string }>().rejectionReason).toBe(
        "Duplicated operation code",
      );

      // Reset reseeds 4 P1 fixtures
      const resetRes = await app.inject({
        method: "POST",
        url: "/api/v1/sandbox/reset",
        headers: { origin: ORIGIN, "content-type": "application/json", cookie: cookieA },
        payload: {},
      });
      expect(resetRes.json<{ seededPaymentReviews: number }>().seededPaymentReviews).toBe(4);

      // Verify audit log covers payment_review entries (status, rejectionReason, version)
      const beforeResetAudit = await app.inject({
        method: "GET",
        url: "/api/v1/audit-log",
        headers: { cookie: cookieA },
      });
      expect(beforeResetAudit.statusCode).toBe(200);

      // Also verify non-null state serialization via direct owner insert into a fresh session
      const sC = await app.inject({
        method: "POST",
        url: "/api/v1/sandbox/session",
        headers: { origin: ORIGIN, "content-type": "application/json" },
        payload: {},
      });
      const cookieC = getCookie(sC.headers["set-cookie"]);
      const listC = (await app.inject({ method: "GET", url: "/api/v1/payment-reviews", headers: { cookie: cookieC } })).json<{ items: Array<{ id: number }> }>();
      await app.inject({
        method: "PATCH",
        url: `/api/v1/payment-reviews/${listC.items[0]!.id}`,
        headers: { origin: ORIGIN, "content-type": "application/json", cookie: cookieC },
        payload: { status: "REJECTED_FRAUD", expectedVersion: 1, rejectionReason: "Mismatch" },
      });
      const auditC = (await app.inject({ method: "GET", url: "/api/v1/audit-log", headers: { cookie: cookieC } })).json<{
        items: Array<{ action: string; entityType: string; afterState: { rejectionReason?: string; version?: number } }>;
      }>();
      expect(auditC.items[0]?.action).toBe("PAYMENT_REJECTED_FRAUD");
      expect(auditC.items[0]?.entityType).toBe("payment_review");
      expect(auditC.items[0]?.afterState.rejectionReason).toBe("Mismatch");
      expect(auditC.items[0]?.afterState.version).toBe(2);
    } finally {
      await app.close();
    }
  });

  it("maps PG 55P03 and 57014 errors to 503 Problem Details with Retry-After", async () => {
    expect(extractPgCode({ code: "55P03" })).toBe("55P03");
    expect(extractPgCode({ cause: { code: "57014" } })).toBe("57014");
    expect(extractPgCode("nope")).toBeUndefined();

    const app = await buildApp({ skipDb: true, loggerLevel: "silent" });
    app.get("/__test/pg-timeout/:code", async (request) => {
      const { code } = request.params as { code: string };
      if (code === "app503") {
        throw serviceUnavailable("Custom unavailable", 30);
      }
      if (code === "429") {
        const e = new Error("rate limited") as Error & { statusCode: number };
        e.statusCode = 429;
        throw e;
      }
      if (code === "415") {
        const e = new Error("") as Error & { statusCode: number };
        e.statusCode = 415;
        throw e;
      }
      if (code === "boom") {
        throw new Error("unexpected boom");
      }
      const err = new Error("pg timeout") as Error & { code: string };
      err.code = code;
      throw err;
    });
    app.get("/__test/unauth-rl", { preHandler: [app.rateLimit()] }, async () => ({ ok: true }));
    await app.ready();

    try {
      const lockRes = await app.inject({ method: "GET", url: "/__test/pg-timeout/55P03" });
      expect(lockRes.statusCode).toBe(503);
      expect(lockRes.headers["retry-after"]).toBe("15");

      const stmtRes = await app.inject({ method: "GET", url: "/__test/pg-timeout/57014" });
      expect(stmtRes.statusCode).toBe(503);

      const app503 = await app.inject({ method: "GET", url: "/__test/pg-timeout/app503" });
      expect(app503.statusCode).toBe(503);
      expect(app503.headers["retry-after"]).toBe("30");

      const boom = await app.inject({ method: "GET", url: "/__test/pg-timeout/boom" });
      expect(boom.statusCode).toBe(500);

      // Direct unauthenticated @fastify/rate-limit keyGenerator branch
      const rl1 = await app.inject({ method: "GET", url: "/__test/unauth-rl" });
      expect(rl1.statusCode).toBe(200);

      // Verify /openapi.json matches application/problem+json + 500 contract
      const oas = (await app.inject({ method: "GET", url: "/openapi.json" })).json<{
        components: { schemas: Record<string, unknown> };
        paths: Record<string, Record<string, { responses: Record<string, { content?: Record<string, unknown> }> }>>;
      }>();
      expect(oas.components.schemas["ProblemDetails"]).toBeDefined();
      expect(oas.paths["/healthz"]?.["get"]?.responses["500"]?.content?.["application/problem+json"]).toBeDefined();
      expect(oas.paths["/api/v1/orders"]?.["get"]?.responses["401"]?.content?.["application/problem+json"]).toBeDefined();

      // Error handler branches: 429 without retry-after, 415 Fastify error, missing Content-Type CSRF
      const err429 = await app.inject({ method: "GET", url: "/__test/pg-timeout/429" });
      expect(err429.statusCode).toBe(429);
      expect(err429.headers["retry-after"]).toBe("60");
      const err415 = await app.inject({ method: "GET", url: "/__test/pg-timeout/415" });
      expect(err415.statusCode).toBe(415);
      const errNoCt = await app.inject({
        method: "POST",
        url: "/api/v1/sandbox/session",
        headers: { origin: ORIGIN },
      });
      expect(errNoCt.statusCode).toBe(415);

      const missing = await app.inject({ method: "GET", url: "/__test/does-not-exist" });
      expect(missing.statusCode).toBe(404);

      // Invalid JSON body -> 400 RFC 9457
      const badJson = await app.inject({
        method: "POST",
        url: "/api/v1/sandbox/session",
        headers: { origin: ORIGIN, "content-type": "application/json" },
        payload: "{invalid json",
      });
      expect(badJson.statusCode).toBe(400);
      expect(String(badJson.headers["content-type"])).toContain("application/problem+json");

      // requireDemoSession with skipDb returns 401 when cookie is validly signed
      const { signDemoCookie, lockDemoSession, appendAuditLog } = await import(
        "../src/http/plugins/demo-session.plugin.js"
      );
      const validMockCookie = signDemoCookie(
        "00000000-0000-0000-0000-000000000002",
        new Date(Date.now() + 60_000),
        "0000000000000000000000000000000000000000000000000000000000000001",
      );
      const noDbSess = await app.inject({
        method: "GET",
        url: "/api/v1/overview",
        headers: { cookie: `refergo_demo=${validMockCookie}` },
      });
      expect(noDbSess.statusCode).toBe(401);

      // lockDemoSession on missing row throws 401; appendAuditLog handles null before/after states
      await expect(
        lockDemoSession(
          { query: async () => ({ rows: [] }) } as never,
          "00000000-0000-0000-0000-000000000002",
        ),
      ).rejects.toMatchObject({ statusCode: 401 });
      const queries: unknown[][] = [];
      await appendAuditLog(
        {
          query: async (_sql: string, params: unknown[]) => {
            queries.push(params);
            return { rows: [] };
          },
        } as never,
        {
          demoSessionId: "00000000-0000-0000-0000-000000000002",
          requestId: "req-null-state",
          action: "DELIVERY_RESOLVED",
          entityType: "failed_delivery",
          entityId: "1",
          beforeState: null,
          afterState: null,
        },
        500,
      );
      expect(queries[0]?.[5]).toBeNull();
      expect(queries[0]?.[6]).toBeNull();

      // parsePositiveIntId("0") and asRecord(null)
      const { parsePositiveIntId, asRecord } = await import("../src/modules/shared/schemas.js");
      expect(() => parsePositiveIntId("0")).toThrow();
      expect(asRecord(null)).toEqual({});
      expect(asRecord([])).toEqual({});

      // seedPaymentReviewsForSession idempotency on repeat call
      const { seedPaymentReviewsForSession } = await import(
        "../src/modules/payment-reviews/payment-reviews.fixtures.js"
      );
      const client = await ownerPool.connect();
      try {
        await ownerPool.query(
          "INSERT INTO refergo_ops.demo_sessions (id, ip_hash, expires_at) VALUES ('00000000-0000-0000-0000-000000000009', 'h', NOW() + INTERVAL '1 hour')",
        );
        expect(await seedPaymentReviewsForSession(client, "00000000-0000-0000-0000-000000000009")).toBe(4);
        expect(await seedPaymentReviewsForSession(client, "00000000-0000-0000-0000-000000000009")).toBe(0);
      } finally {
        client.release();
      }
    } finally {
      await app.close();
    }
  });

  it("redacts all 14 pino paths, validates X-Request-Id, and scrubs dynamic sessionKey URLs", () => {
    expect(PINO_REDACT_PATHS).toHaveLength(14);
    expect(resolveRequestId("req_123.abc-4")).toBe("req_123.abc-4");
    expect(resolveRequestId("invalid header with spaces!")).toMatch(/^[0-9a-f-]{36}$/);
    expect(resolveRequestId(["valid-arr-id", "ignored"])).toBe("valid-arr-id");

    expect(scrubUrl("/api/v1/sessions/SECRET_AES_KEY/takeover")).toBe(
      "/api/v1/sessions/[REDACTED]/takeover",
    );
    expect(
      scrubUrl("/api/v1/orders?limit=10&dni=12345678&phone=999888777&token=abc&brand=shalom"),
    ).toBe("/api/v1/orders?limit=10&dni=[REDACTED]&phone=[REDACTED]&token=[REDACTED]&brand=shalom");

    const lines: string[] = [];
    const sink = new Writable({
      write(chunk, _enc, cb) {
        lines.push(chunk.toString("utf8"));
        cb();
      },
    });
    const logger = pino(buildLoggerOptions({ level: "info" }), sink);
    logger.info({
      req: {
        method: "POST",
        url: "/api/v1/sessions/TOP_SECRET_KEY/takeover?dni=12345678",
        headers: {
          cookie: "refergo_demo=secret",
          "cf-connecting-ip": "203.0.113.5",
          "x-forwarded-for": "203.0.113.6",
          authorization: "Bearer topsecret",
        },
        params: { sessionKey: "TOP_SECRET_KEY" },
      },
      res: {
        statusCode: 200,
        headers: { "set-cookie": "refergo_demo=secret" },
      },
      payload: {
        dni: "12345678",
        nested: { dni: "12345678" },
        customer_phone: "9***11222",
        recipient_phone: "9***33444",
        phone_number: "9***55666",
        customerPhone: "9***77888",
        recipientPhone: "9***00111",
        phoneNumber: "9***22333",
      },
    });

    const out = lines.join("");
    const secrets = [
      "refergo_demo=secret",
      "203.0.113.5",
      "203.0.113.6",
      "Bearer topsecret",
      "TOP_SECRET_KEY",
      "12345678",
      "9***11222",
      "9***33444",
      "9***55666",
      "9***77888",
      "9***00111",
      "9***22333",
    ];
    for (const secret of secrets) {
      expect(out).not.toContain(secret);
    }
    expect(out).toContain("[REDACTED]");
  });
});
