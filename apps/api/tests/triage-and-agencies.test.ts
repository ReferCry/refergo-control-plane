import type { FastifyInstance } from "fastify";
import pg from "pg";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { parseEnv, type AppEnv } from "../src/config/env.js";
import { buildApp } from "../src/http/app.js";
import { escapeLikePattern } from "../src/modules/agencies/agencies.routes.js";
import { maskPhoneValue } from "../src/modules/orders/orders.routes.js";
import { resolveDisplayPhoneMasked } from "../src/modules/sessions/sessions.routes.js";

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
    ENABLE_PAYMENT_REVIEWS: "false",
    ...overrides,
  });
}

function getCookie(setCookie: string | string[] | undefined): string {
  const list = Array.isArray(setCookie) ? setCookie : setCookie ? [setCookie] : [];
  const pair = list.find((s) => s.startsWith("refergo_demo="))?.split(";")[0];
  if (!pair) throw new Error("Missing refergo_demo cookie");
  return pair;
}

describe("Health, OpenAPI, overview, orders, triage, failed deliveries, agencies, and sync runs", () => {
  let ownerPool: pg.Pool;
  let app: FastifyInstance;
  let cookie: string;

  beforeAll(async () => {
    ownerPool = new pg.Pool({ connectionString: OWNER_DSN, max: 2 });
    app = await buildApp({ env: makeEnv() });
    await app.ready();
  });

  afterEach(async () => {
    await ownerPool.query(
      "TRUNCATE refergo_ops.demo_sessions, refergo_ops.ip_session_limits RESTART IDENTITY CASCADE",
    );
  });

  afterAll(async () => {
    await app.close();
    await ownerPool.end();
  });

  async function bootstrapCookie(): Promise<string> {
    const res = await app.inject({
      method: "POST",
      url: "/api/v1/sandbox/session",
      headers: { origin: ORIGIN, "content-type": "application/json" },
      payload: {},
    });
    expect(res.statusCode).toBe(200);
    return getCookie(res.headers["set-cookie"]);
  }

  it("serves /healthz, /readyz, /openapi.json (17 paths), and /readyz 503 when DB is absent", async () => {
    const h = await app.inject({ method: "GET", url: "/healthz" });
    expect(h.statusCode).toBe(200);
    expect(h.json()).toEqual({ status: "ok" });

    const r = await app.inject({ method: "GET", url: "/readyz" });
    expect(r.statusCode).toBe(200);
    expect(r.json()).toEqual({ status: "ready" });

    const specRes = await app.inject({ method: "GET", url: "/openapi.json" });
    expect(specRes.statusCode).toBe(200);
    const spec = specRes.json<{ openapi: string; paths: Record<string, unknown> }>();
    expect(spec.openapi).toBe("3.1.0");
    expect(Object.keys(spec.paths).length).toBe(17);
    expect(spec.paths["/openapi.json"]).toBeUndefined();

    const noDbApp = await buildApp({ skipDb: true, loggerLevel: "silent" });
    await noDbApp.ready();
    try {
      const nr = await noDbApp.inject({ method: "GET", url: "/readyz" });
      expect(nr.statusCode).toBe(503);
      expect(nr.headers["retry-after"]).toBe("15");

      // requirePgPool throws 503 when skipDb is true
      const noDbOv = await noDbApp.inject({ method: "POST", url: "/api/v1/sandbox/session", headers: { origin: ORIGIN, "content-type": "application/json" }, payload: {} });
      expect(noDbOv.statusCode).toBe(503);
    } finally {
      await noDbApp.close();
    }

    // /readyz returns 503 when baseline agencies is empty or query throws
    const emptyApp = await buildApp({ skipDb: true, loggerLevel: "silent" });
    (emptyApp as unknown as { pgPool: { query: (sql: string) => Promise<unknown> } }).pgPool = {
      query: async (sql: string) =>
        sql.includes("EXISTS") ? { rows: [{ has_agencies: false }] } : { rows: [] },
    };
    await emptyApp.ready();
    try {
      const er = await emptyApp.inject({ method: "GET", url: "/readyz" });
      expect(er.statusCode).toBe(503);
      expect(er.headers["retry-after"]).toBe("15");
    } finally {
      await emptyApp.close();
    }

    const errApp = await buildApp({ skipDb: true, loggerLevel: "silent" });
    (errApp as unknown as { pgPool: { query: () => Promise<unknown> } }).pgPool = {
      query: async () => {
        throw new Error("db connection lost");
      },
    };
    await errApp.ready();
    try {
      const er = await errApp.inject({ method: "GET", url: "/readyz" });
      expect(er.statusCode).toBe(503);
      expect(er.headers["retry-after"]).toBe("15");
    } finally {
      await errApp.close();
    }
  });

  it("returns overview KPIs, America/Lima rate limits, and orders without raw_payload", async () => {
    cookie = await bootstrapCookie();

    const ov = await app.inject({ method: "GET", url: "/api/v1/overview", headers: { cookie } });
    expect(ov.statusCode).toBe(200);
    const ovBody = ov.json<{
      ordersCount: number;
      activeTakeovers: number;
      openEscalations: number;
      unresolvedDeliveries: number;
      latestSyncRun: { status: string; abortedReason: string | null } | null;
      rateLimits: { bucketDate: string; metrics: { waOutboundMsgs: number; aiTurns: number } };
    }>();
    expect(ovBody.ordersCount).toBeGreaterThanOrEqual(4);
    expect(ovBody.activeTakeovers).toBe(1);
    expect(ovBody.openEscalations).toBeGreaterThanOrEqual(4);
    expect(ovBody.unresolvedDeliveries).toBeGreaterThanOrEqual(3);
    expect(ovBody.latestSyncRun?.status).toBe("aborted_circuit_breaker");
    expect(ovBody.rateLimits.bucketDate).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(ovBody.rateLimits.metrics.waOutboundMsgs).toBe(134);

    const ord = await app.inject({ method: "GET", url: "/api/v1/orders?limit=10&offset=0", headers: { cookie } });
    expect(ord.statusCode).toBe(200);
    const ordBody = ord.json<{ items: Array<Record<string, unknown>>; total: number }>();
    expect(ordBody.total).toBeGreaterThanOrEqual(4);
    for (const item of ordBody.items) {
      expect(item["raw_payload"]).toBeUndefined();
      expect(item["rawPayload"]).toBeUndefined();
      expect(item["dni"]).toBe("12345678");
    }

    // Helper coverage for phone masking & display phone masking
    expect(maskPhoneValue("9***1234")).toBe("9***1234");
    expect(maskPhoneValue("999123456")).toBe("9***3456");
    expect(maskPhoneValue("123")).toBe("***");
    expect(resolveDisplayPhoneMasked("999123456", {})).toBe("99***456");
    expect(resolveDisplayPhoneMasked("conv:abc", {})).toBe("conv:abc");
    expect(resolveDisplayPhoneMasked("999123456", { displayPhoneMasked: "+51 9** *** 111" })).toBe("+51 9** *** 111");
  });

  it("handles escalations triage, failed delivery resolution, 404/409/400 errors, and audit-log enums", async () => {
    cookie = await bootstrapCookie();

    // Invalid :id -> 400
    expect(
      (
        await app.inject({
          method: "PATCH",
          url: "/api/v1/escalations/abc",
          headers: { origin: ORIGIN, "content-type": "application/json", cookie },
          payload: { status: "HANDLED" },
        })
      ).statusCode,
    ).toBe(400);

    // Filter escalations by category & status
    const escList = await app.inject({
      method: "GET",
      url: "/api/v1/escalations?status=OPEN&category=FRUSTRATION_OR_RISK",
      headers: { cookie },
    });
    expect(escList.statusCode).toBe(200);
    const esc = escList.json<{ items: Array<{ id: number; sessionKey: string }> }>().items[0]!;
    expect(esc.sessionKey.length).toBeGreaterThan(20);

    // Triage OPEN -> HANDLED
    const okEsc = await app.inject({
      method: "PATCH",
      url: `/api/v1/escalations/${esc.id}`,
      headers: { origin: ORIGIN, "content-type": "application/json", cookie },
      payload: { status: "HANDLED", resolutionNote: "Resolved in triage test" },
    });
    expect(okEsc.statusCode).toBe(200);

    // Repeat -> 409
    const dupEsc = await app.inject({
      method: "PATCH",
      url: `/api/v1/escalations/${esc.id}`,
      headers: { origin: ORIGIN, "content-type": "application/json", cookie },
      payload: { status: "DISMISSED" },
    });
    expect(dupEsc.statusCode).toBe(409);

    // Missing -> 404
    const missingEsc = await app.inject({
      method: "PATCH",
      url: "/api/v1/escalations/999999",
      headers: { origin: ORIGIN, "content-type": "application/json", cookie },
      payload: { status: "HANDLED" },
    });
    expect(missingEsc.statusCode).toBe(404);

    // Failed deliveries list & filter
    const fdList = await app.inject({
      method: "GET",
      url: "/api/v1/failed-deliveries?resolved=false",
      headers: { cookie },
    });
    expect(fdList.statusCode).toBe(200);
    const fd = fdList.json<{ items: Array<{ id: number; channel: string }> }>().items[0]!;

    const okFd = await app.inject({
      method: "PATCH",
      url: `/api/v1/failed-deliveries/${fd.id}`,
      headers: { origin: ORIGIN, "content-type": "application/json", cookie },
      payload: { resolved: true, resolutionNote: "Replayed webhook" },
    });
    expect(okFd.statusCode).toBe(200);
    expect(okFd.json<{ resolved: boolean }>().resolved).toBe(true);

    // Repeat resolve -> 409
    const dupFd = await app.inject({
      method: "PATCH",
      url: `/api/v1/failed-deliveries/${fd.id}`,
      headers: { origin: ORIGIN, "content-type": "application/json", cookie },
      payload: { resolved: true },
    });
    expect(dupFd.statusCode).toBe(409);

    // Missing -> 404
    const missingFd = await app.inject({
      method: "PATCH",
      url: "/api/v1/failed-deliveries/999999",
      headers: { origin: ORIGIN, "content-type": "application/json", cookie },
      payload: { resolved: true },
    });
    expect(missingFd.statusCode).toBe(404);

    // Audit log contains closed enum entries
    const audit = await app.inject({ method: "GET", url: "/api/v1/audit-log", headers: { cookie } });
    const auditItems = audit.json<{ items: Array<{ action: string; entityType: string }> }>().items;
    expect(auditItems.map((i) => i.action)).toEqual(
      expect.arrayContaining(["ESCALATION_TRIAGED", "DELIVERY_RESOLVED"]),
    );
    expect(auditItems.map((i) => i.entityType)).toEqual(
      expect.arrayContaining(["escalation", "failed_delivery"]),
    );

    // Unfiltered failed-deliveries and resolved=true branch
    const fdAll = await app.inject({ method: "GET", url: "/api/v1/failed-deliveries", headers: { cookie } });
    expect(fdAll.statusCode).toBe(200);
    const fdResolved = await app.inject({
      method: "GET",
      url: "/api/v1/failed-deliveries?resolved=true",
      headers: { cookie },
    });
    expect(fdResolved.json<{ total: number }>().total).toBe(1);

    // Resolve another failed delivery without resolutionNote
    const fdUnres = (
      await app.inject({ method: "GET", url: "/api/v1/failed-deliveries?resolved=false", headers: { cookie } })
    ).json<{ items: Array<{ id: number }> }>().items[0]!;
    const okFdNoNote = await app.inject({
      method: "PATCH",
      url: `/api/v1/failed-deliveries/${fdUnres.id}`,
      headers: { origin: ORIGIN, "content-type": "application/json", cookie },
      payload: { resolved: true },
    });
    expect(okFdNoNote.statusCode).toBe(200);
    expect(okFdNoNote.json<{ resolutionNote: string | null }>().resolutionNote).toBeNull();

    // Unfiltered escalations & triage without note
    const escAll = (
      await app.inject({ method: "GET", url: "/api/v1/escalations", headers: { cookie } })
    ).json<{ items: Array<{ id: number; status: string }> }>();
    const openEsc = escAll.items.find((e) => e.status === "OPEN")!;
    const escNoNote = await app.inject({
      method: "PATCH",
      url: `/api/v1/escalations/${openEsc.id}`,
      headers: { origin: ORIGIN, "content-type": "application/json", cookie },
      payload: { status: "DISMISSED" },
    });
    expect(escNoNote.statusCode).toBe(200);
    expect(escNoNote.json<{ resolutionNote: string | null }>().resolutionNote).toBeNull();

    // Overview empty-sync / empty-rate-limits fallback branches
    const emptyOvApp = await buildApp({ env: makeEnv(), skipDb: true, loggerLevel: "silent" });
    (emptyOvApp as unknown as { pgPool: { query: (sql: string) => Promise<unknown> } }).pgPool = {
      query: async (sql: string) => {
        if (sql.includes("FROM refergo_ops.demo_sessions")) {
          return { rows: [{ id: "00000000-0000-0000-0000-000000000001", expires_at: new Date(Date.now() + 60_000) }] };
        }
        if (sql.includes("orders_count")) {
          return { rows: [] };
        }
        if (sql.includes("agency_sync_runs")) {
          return { rows: [] };
        }
        if (sql.includes("bucket_date")) {
          return { rows: [] };
        }
        return { rows: [] };
      },
    };
    await emptyOvApp.ready();
    try {
      const { signDemoCookie } = await import("../src/http/plugins/demo-session.plugin.js");
      const mockCookie = signDemoCookie(
        "00000000-0000-0000-0000-000000000001",
        new Date(Date.now() + 60_000),
        "1111111111111111111111111111111111111111111111111111111111111111",
      );
      const emptyOv = await emptyOvApp.inject({
        method: "GET",
        url: "/api/v1/overview",
        headers: { cookie: `refergo_demo=${mockCookie}` },
      });
      expect(emptyOv.statusCode).toBe(200);
      expect(emptyOv.json<{ latestSyncRun: null; ordersCount: number; rateLimits: { bucketDate: string } }>()).toMatchObject({
        ordersCount: 0,
        latestSyncRun: null,
        rateLimits: { bucketDate: "" },
      });
    } finally {
      await emptyOvApp.close();
    }
  });

  it("verifies musl LOWER() accents, accent-insensitive agency search, Haversine, filters, and sync runs", async () => {
    cookie = await bootstrapCookie();

    // Direct musl libc check
    const musl = await ownerPool.query<{ ok: boolean }>(
      "SELECT LOWER('ÁÉÍÓÚÜÑ') = 'áéíóúüñ' AS ok",
    );
    expect(musl.rows[0]?.ok).toBe(true);

    // LIKE escaping
    expect(escapeLikePattern("a%b_c\\d")).toBe("a\\%b\\_c\\\\d");

    // Default excludes inactive synthetic rows
    const activeOnly = await app.inject({ method: "GET", url: "/api/v1/agencies", headers: { cookie } });
    expect(activeOnly.statusCode).toBe(200);
    const activeBody = activeOnly.json<{ items: Array<{ active: boolean }>; total: number }>();
    expect(activeBody.total).toBe(14);
    expect(activeBody.items.every((a) => a.active)).toBe(true);

    // needsReview=true auto-includes inactive rows
    const review = await app.inject({
      method: "GET",
      url: "/api/v1/agencies?needsReview=true&missingCoords=true",
      headers: { cookie },
    });
    expect(review.statusCode).toBe(200);
    const reviewBody = review.json<{ items: Array<{ active: boolean; lat: number | null; distanceKm: number | null }>; total: number }>();
    expect(reviewBody.total).toBe(2);
    expect(reviewBody.items.every((a) => a.lat === null && a.distanceKm === null)).toBe(true);

    // includeInactive=true & missingCoords=false
    const withInactive = await app.inject({
      method: "GET",
      url: "/api/v1/agencies?includeInactive=true&brand=shalom&missingCoords=false",
      headers: { cookie },
    });
    expect(withInactive.statusCode).toBe(200);
    expect(withInactive.json<{ total: number }>().total).toBeGreaterThan(0);

    // Accent-insensitive search
    const accented = await app.inject({
      method: "GET",
      url: `/api/v1/agencies?q=${encodeURIComponent("míraflórés")}`,
      headers: { cookie },
    });
    expect(accented.statusCode).toBe(200);
    expect(accented.json<{ total: number }>().total).toBeGreaterThanOrEqual(1);

    // Search with % wildcard matches literally (0 rows)
    const wildcard = await app.inject({
      method: "GET",
      url: `/api/v1/agencies?q=${encodeURIComponent("100%")}`,
      headers: { cookie },
    });
    expect(wildcard.statusCode).toBe(200);
    expect(wildcard.json<{ total: number }>().total).toBe(0);

    // Paired lat/lng check -> 400
    expect(
      (await app.inject({ method: "GET", url: "/api/v1/agencies?lat=-12.04", headers: { cookie } })).statusCode,
    ).toBe(400);
    expect(
      (await app.inject({ method: "GET", url: "/api/v1/agencies?lat=999&lng=-77.0", headers: { cookie } })).statusCode,
    ).toBe(400);

    // Haversine ranking with NULLS LAST
    const geo = await app.inject({
      method: "GET",
      url: "/api/v1/agencies?includeInactive=true&lat=-12.119&lng=-77.029",
      headers: { cookie },
    });
    expect(geo.statusCode).toBe(200);
    const geoItems = geo.json<{ items: Array<{ distanceKm: number | null }> }>().items;
    const firstNonNull = geoItems[0]?.distanceKm;
    expect(typeof firstNonNull).toBe("number");
    const lastItem = geoItems[geoItems.length - 1];
    expect(lastItem?.distanceKm).toBeNull();

    // Sync runs list
    const syncs = await app.inject({ method: "GET", url: "/api/v1/agency-sync-runs", headers: { cookie } });
    expect(syncs.statusCode).toBe(200);
    const syncItems = syncs.json<{ items: Array<{ status: string; diffSummary: { abortReason?: string } }> }>().items;
    expect(syncItems.some((s) => s.status === "aborted_circuit_breaker" && Boolean(s.diffSummary.abortReason))).toBe(
      true,
    );

    // Extra filter permutations: needsReview=false, escalations status-only & category-only
    const notReview = await app.inject({
      method: "GET",
      url: "/api/v1/agencies?needsReview=false",
      headers: { cookie },
    });
    expect(notReview.statusCode).toBe(200);
    expect(notReview.json<{ total: number }>().total).toBe(14);

    expect(
      (await app.inject({ method: "GET", url: "/api/v1/escalations?status=OPEN", headers: { cookie } })).statusCode,
    ).toBe(200);
    expect(
      (await app.inject({ method: "GET", url: "/api/v1/escalations?category=CLOSING_READY", headers: { cookie } })).statusCode,
    ).toBe(200);
    // Invalid query boolean -> 400 Zod validation error
    const badBool = await app.inject({
      method: "GET",
      url: "/api/v1/agencies?needsReview=maybe",
      headers: { cookie },
    });
    expect(badBool.statusCode).toBe(400);

    // Non-numeric total_pen_raw order edge case (mocked pool)
    const mockOrdersApp = await buildApp({ env: makeEnv(), skipDb: true, loggerLevel: "silent" });
    (mockOrdersApp as unknown as { pgPool: { query: (sql: string) => Promise<unknown> } }).pgPool = {
      query: async (sql: string) => {
        if (sql.includes("FROM refergo_ops.demo_sessions")) {
          return { rows: [{ id: "00000000-0000-0000-0000-000000000001", expires_at: new Date(Date.now() + 60_000) }] };
        }
        if (sql.includes("COUNT(*)")) {
          return { rows: [{ total: 1 }] };
        }
        if (sql.includes("refergo_bot.orders")) {
          return {
            rows: [
              {
                id: "1",
                agency_id: 1,
                agency_name: "Test",
                agency_brand: "shalom",
                external_code: null,
                status: "CONFIRMED",
                dni: "12345678",
                customer_phone: "conv:test",
                recipient_phone: "9***1",
                total_pen_raw: null,
                created_at: new Date(),
              },
            ],
          };
        }
        if (sql.includes("refergo_bot.agency_sync_runs")) {
          return {
            rows: [
              {
                id: "1",
                status: "running",
                started_at: new Date(),
                finished_at: null,
                diff_summary: {},
              },
            ],
          };
        }
        if (sql.includes("refergo_bot.ai_escalations")) {
          return {
            rows: [
              {
                id: "1",
                phone_number: "conv:x",
                category: "OTHER",
                effective_status: "OPEN",
                customer_message: "hi",
                lead_profile: {},
                resolution_note: null,
                created_at: new Date(),
                updated_at: new Date(),
              },
            ],
          };
        }
        if (sql.includes("refergo_bot.failed_deliveries")) {
          return {
            rows: [
              {
                id: "1",
                workflow_id: "wf",
                error_code: "ERR",
                effective_resolved: false,
                resolution_note: null,
                payload_meta: {},
                created_at: new Date(),
              },
            ],
          };
        }
        return { rows: [] };
      },
    };
    await mockOrdersApp.ready();
    try {
      const { signDemoCookie } = await import("../src/http/plugins/demo-session.plugin.js");
      const mockCookie = `refergo_demo=${signDemoCookie(
        "00000000-0000-0000-0000-000000000001",
        new Date(Date.now() + 60_000),
        "1111111111111111111111111111111111111111111111111111111111111111",
      )}`;
      const mo = (await mockOrdersApp.inject({ method: "GET", url: "/api/v1/orders", headers: { cookie: mockCookie } })).json<{
        items: Array<{ totalPen: number | null }>;
      }>();
      expect(mo.items[0]?.totalPen).toBeNull();
      const ms = (await mockOrdersApp.inject({ method: "GET", url: "/api/v1/agency-sync-runs", headers: { cookie: mockCookie } })).json<{
        items: Array<{ finishedAt: string | null }>;
      }>();
      expect(ms.items[0]?.finishedAt).toBeNull();
      const me = (await mockOrdersApp.inject({ method: "GET", url: "/api/v1/escalations", headers: { cookie: mockCookie } })).json<{
        items: Array<{ leadProfile: Record<string, unknown> }>;
      }>();
      expect(me.items[0]?.leadProfile).toEqual({});
      const mf = (await mockOrdersApp.inject({ method: "GET", url: "/api/v1/failed-deliveries", headers: { cookie: mockCookie } })).json<{
        items: Array<{ channel: string; payloadMeta: Record<string, unknown> }>;
      }>();
      expect(mf.items[0]?.channel).toBe("unknown");
      expect(mf.items[0]?.payloadMeta).toEqual({});
    } finally {
      await mockOrdersApp.close();
    }
  });

  it("validates production env fail-fast invariants", () => {
    expect(() =>
      parseEnv({
        NODE_ENV: "production",
        DATABASE_URL: APP_DSN,
        DEMO_COOKIE_SECRET: "0000000000000000000000000000000000000000000000000000000000000001",
        IP_HASH_SECRET: "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
        SESSION_KEY_SECRET: "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb",
        CORS_ORIGIN: "https://refergo-ops.refer-pc.dev",
        COOKIE_MODE: "local_dev",
      }),
    ).toThrow(/COOKIE_MODE|placeholder/i);

    expect(() =>
      parseEnv({
        NODE_ENV: "production",
        DATABASE_URL: APP_DSN,
        DEMO_COOKIE_SECRET: "cccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc",
        IP_HASH_SECRET: "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
        SESSION_KEY_SECRET: "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb",
        CORS_ORIGIN: "*",
        COOKIE_MODE: "host_secure",
      }),
    ).toThrow(/CORS_ORIGIN/i);

    expect(() =>
      parseEnv({
        NODE_ENV: "development",
        DATABASE_URL: APP_DSN,
        DEMO_COOKIE_SECRET: "short",
        IP_HASH_SECRET: "short",
        SESSION_KEY_SECRET: "short",
      }),
    ).toThrow();
  });
});
