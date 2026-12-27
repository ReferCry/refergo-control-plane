import { randomUUID } from "node:crypto";
import type { FastifyInstance } from "fastify";
import pg from "pg";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { parseEnv, type AppEnv } from "../src/config/env.js";
import { buildApp } from "../src/http/app.js";
import { getCookieName, signDemoCookie, verifyDemoCookie } from "../src/http/plugins/demo-session.plugin.js";
import {
  extractClientIp,
  hashClientIp,
  isIpInCidr,
  isIpInCidrs,
  normalizeIpForLimit,
  remainingUtcHourSeconds,
} from "../src/http/plugins/rate-limit.plugin.js";
import { REAPER_LOCK_ID, runExpiredSessionReaper } from "../src/http/reaper.js";
import { decryptSessionKey, encryptSessionKey } from "../src/http/session-key.js";

const ORIGIN = "http://localhost:5173";
const PRIMARY_COOKIE_SECRET = "1111111111111111111111111111111111111111111111111111111111111111";
const PREV_COOKIE_SECRET = "2222222222222222222222222222222222222222222222222222222222222222";
const IP_HASH_SECRET = "3333333333333333333333333333333333333333333333333333333333333333";
const PRIMARY_SESSION_SECRET = "4444444444444444444444444444444444444444444444444444444444444444";
const PREV_SESSION_SECRET = "5555555555555555555555555555555555555555555555555555555555555555";

const APP_DSN = process.env["TEST_DATABASE_URL"]!;
const OWNER_DSN = process.env["TEST_DATABASE_MIGRATION_URL"]!;

function makeEnv(overrides: Record<string, string | undefined> = {}): AppEnv {
  return parseEnv({
    NODE_ENV: "test",
    PORT: "3000",
    HOST: "127.0.0.1",
    DATABASE_URL: APP_DSN,
    DEMO_COOKIE_SECRET: PRIMARY_COOKIE_SECRET,
    DEMO_COOKIE_SECRET_PREVIOUS: PREV_COOKIE_SECRET,
    IP_HASH_SECRET,
    SESSION_KEY_SECRET: PRIMARY_SESSION_SECRET,
    SESSION_KEY_SECRET_PREVIOUS: PREV_SESSION_SECRET,
    CORS_ORIGIN: ORIGIN,
    COOKIE_MODE: "local_dev",
    TRUST_CLOUDFLARE_HEADERS: "false",
    TRUSTED_PROXY_CIDRS: "127.0.0.1/32",
    ENABLE_PAYMENT_REVIEWS: "false",
    MAX_DELTAS_PER_SESSION: "200",
    MAX_AUDIT_LOG_PER_SESSION: "500",
    GLOBAL_MAX_ACTIVE_SESSIONS: "2000",
    RATE_LIMIT_MUTATIONS_PER_MIN: "60",
    SESSION_TTL_MINUTES: "45",
    IP_SESSIONS_PER_HOUR: "20",
    ...overrides,
  });
}

function extractCookieHeader(setCookieHeader: string | string[] | undefined, cookieName = "refergo_demo"): string {
  const list = Array.isArray(setCookieHeader) ? setCookieHeader : setCookieHeader ? [setCookieHeader] : [];
  for (const entry of list) {
    const pair = entry.split(";")[0]?.trim();
    if (pair && pair.startsWith(`${cookieName}=`)) {
      return pair;
    }
  }
  throw new Error(`Cookie ${cookieName} not found in set-cookie header`);
}

async function initSession(app: FastifyInstance, remoteAddress = "127.0.0.1", extraHeaders: Record<string, string> = {}) {
  const res = await app.inject({
    method: "POST",
    url: "/api/v1/sandbox/session",
    headers: {
      origin: ORIGIN,
      "content-type": "application/json",
      ...extraHeaders,
    },
    remoteAddress,
    payload: {},
  });
  return res;
}

describe("Isolation, takeover locks, rate limits, reaper, and p1_app privileges", () => {
  let ownerPool: pg.Pool;
  let appPool: pg.Pool;
  let app: FastifyInstance;

  beforeAll(async () => {
    ownerPool = new pg.Pool({ connectionString: OWNER_DSN, max: 2 });
    appPool = new pg.Pool({ connectionString: APP_DSN, max: 2 });
    await ownerPool.query(
      "TRUNCATE refergo_ops.demo_sessions, refergo_ops.ip_session_limits RESTART IDENTITY CASCADE",
    );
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
    await appPool.end();
  });

  it("isolates concurrent visitor sessions and resets only caller deltas", async () => {
    const resA = await initSession(app);
    const resB = await initSession(app);
    expect(resA.statusCode).toBe(200);
    expect(resB.statusCode).toBe(200);
    const bodyA = resA.json<{ isNew: boolean; ttlMinutes: number; features: { paymentReviews: boolean } }>();
    expect(bodyA.isNew).toBe(true);
    expect(bodyA.ttlMinutes).toBe(45);
    expect(bodyA.features.paymentReviews).toBe(false);

    const cookieA = extractCookieHeader(resA.headers["set-cookie"]);
    const cookieB = extractCookieHeader(resB.headers["set-cookie"]);
    expect(cookieA).not.toBe(cookieB);

    // Reuse cookieA does not create new session or increment ip_session_limits
    const reuseA = await initSession(app, "127.0.0.1", { cookie: cookieA });
    expect(reuseA.statusCode).toBe(200);
    expect(reuseA.json<{ isNew: boolean }>().isNew).toBe(false);
    const limitRow = await ownerPool.query<{ session_count: number }>(
      "SELECT session_count FROM refergo_ops.ip_session_limits",
    );
    expect(limitRow.rows[0]?.session_count).toBe(2);

    // Recruiter A triages first escalation
    const escListA = await app.inject({
      method: "GET",
      url: "/api/v1/escalations",
      headers: { cookie: cookieA },
    });
    const firstEsc = escListA.json<{ items: Array<{ id: number; status: string }> }>().items[0]!;
    expect(firstEsc.status).toBe("OPEN");

    const patchA = await app.inject({
      method: "PATCH",
      url: `/api/v1/escalations/${firstEsc.id}`,
      headers: { origin: ORIGIN, "content-type": "application/json", cookie: cookieA },
      payload: { status: "HANDLED", resolutionNote: "Handled by A" },
    });
    expect(patchA.statusCode).toBe(200);
    expect(patchA.json<{ status: string }>().status).toBe("HANDLED");

    // Recruiter B still sees OPEN
    const escListB = await app.inject({
      method: "GET",
      url: "/api/v1/escalations",
      headers: { cookie: cookieB },
    });
    const bItem = escListB.json<{ items: Array<{ id: number; status: string }> }>().items.find((i) => i.id === firstEsc.id)!;
    expect(bItem.status).toBe("OPEN");

    // Audit log is isolated per session
    const auditA = await app.inject({ method: "GET", url: "/api/v1/audit-log", headers: { cookie: cookieA } });
    const auditB = await app.inject({ method: "GET", url: "/api/v1/audit-log", headers: { cookie: cookieB } });
    expect(auditA.json<{ total: number }>().total).toBe(1);
    expect(auditB.json<{ total: number }>().total).toBe(0);

    // Reset A clears only A
    const resetA = await app.inject({
      method: "POST",
      url: "/api/v1/sandbox/reset",
      headers: { origin: ORIGIN, "content-type": "application/json", cookie: cookieA },
      payload: {},
    });
    expect(resetA.statusCode).toBe(200);
    expect(resetA.json<{ clearedDeltas: number; seededPaymentReviews: number }>()).toMatchObject({
      clearedDeltas: 1,
      seededPaymentReviews: 0,
    });
    const auditAAfter = await app.inject({ method: "GET", url: "/api/v1/audit-log", headers: { cookie: cookieA } });
    expect(auditAAfter.json<{ total: number }>().total).toBe(0);
  });

  it("enforces GREATEST() on 45m lock, RELEASE masking, idempotent release, and overview decrement", async () => {
    const res = await initSession(app);
    const cookie = extractCookieHeader(res.headers["set-cookie"]);

    const lockedKey = encryptSessionKey("conv:demo-locked-45m", PRIMARY_SESSION_SECRET);
    const unpausedKey = encryptSessionKey("conv:demo-unpaused-01", PRIMARY_SESSION_SECRET);

    const overviewBefore = (
      await app.inject({ method: "GET", url: "/api/v1/overview", headers: { cookie } })
    ).json<{ activeTakeovers: number }>();
    expect(overviewBefore.activeTakeovers).toBe(1);

    // Extend unpaused session -> ~30m from now
    const extUnpaused = await app.inject({
      method: "POST",
      url: `/api/v1/sessions/${unpausedKey}/takeover`,
      headers: { origin: ORIGIN, "content-type": "application/json", cookie },
      payload: { action: "extend_30m" },
    });
    expect(extUnpaused.statusCode).toBe(200);
    const unpausedUntil = new Date(extUnpaused.json<{ effectiveLockUntil: string }>().effectiveLockUntil).getTime();
    const diffUnpausedMin = (unpausedUntil - Date.now()) / 60_000;
    expect(diffUnpausedMin).toBeGreaterThan(28);
    expect(diffUnpausedMin).toBeLessThan(32);

    // Ensure synthetic 45m baseline lock is fresh (mirrors deploy/refresh-demo-timestamps.sh)
    const baseLockedRes = await ownerPool.query<{ human_takeover_until: Date }>(
      `UPDATE refergo_bot.bot_sessions
       SET human_takeover_until = NOW() + INTERVAL '45 minutes'
       WHERE phone_number = 'conv:demo-locked-45m'
       RETURNING human_takeover_until`,
    );
    const baselineLockedMs = baseLockedRes.rows[0]!.human_takeover_until.getTime();

    // Extend 45m-locked session -> GREATEST() preserves exact longer baseline lock
    const extLocked = await app.inject({
      method: "POST",
      url: `/api/v1/sessions/${lockedKey}/takeover`,
      headers: { origin: ORIGIN, "content-type": "application/json", cookie },
      payload: { action: "extend_30m" },
    });
    expect(extLocked.statusCode).toBe(200);
    const lockedUntil = new Date(extLocked.json<{ effectiveLockUntil: string }>().effectiveLockUntil).getTime();
    expect(Math.abs(lockedUntil - baselineLockedMs)).toBeLessThan(1000);
    expect(lockedUntil).toBeGreaterThan(Date.now() + 30 * 60_000);

    // Release 45m-locked session -> masks baseline lock
    const rel1 = await app.inject({
      method: "POST",
      url: `/api/v1/sessions/${lockedKey}/takeover`,
      headers: { origin: ORIGIN, "content-type": "application/json", cookie },
      payload: { action: "release" },
    });
    expect(rel1.statusCode).toBe(200);
    expect(rel1.json<{ overrideKind: string; effectiveLockUntil: string | null }>()).toMatchObject({
      overrideKind: "RELEASE",
      effectiveLockUntil: null,
    });

    // Overview activeTakeovers decremented (only unpaused session remains extended)
    const overviewAfterRel = (
      await app.inject({ method: "GET", url: "/api/v1/overview", headers: { cookie } })
    ).json<{ activeTakeovers: number }>();
    expect(overviewAfterRel.activeTakeovers).toBe(1);

    // Idempotent second release returns 200
    const rel2 = await app.inject({
      method: "POST",
      url: `/api/v1/sessions/${lockedKey}/takeover`,
      headers: { origin: ORIGIN, "content-type": "application/json", cookie },
      payload: { action: "release" },
    });
    expect(rel2.statusCode).toBe(200);

    // Re-extend after RELEASE yields ~30m (does NOT resurrect baseline 45m lock)
    const reExt = await app.inject({
      method: "POST",
      url: `/api/v1/sessions/${lockedKey}/takeover`,
      headers: { origin: ORIGIN, "content-type": "application/json", cookie },
      payload: { action: "extend_30m" },
    });
    expect(reExt.statusCode).toBe(200);
    const reExtUntil = new Date(reExt.json<{ effectiveLockUntil: string }>().effectiveLockUntil).getTime();
    const reExtMin = (reExtUntil - Date.now()) / 60_000;
    expect(reExtMin).toBeGreaterThan(28);
    expect(reExtMin).toBeLessThan(32);

    // Malformed sessionKey -> 400; valid encrypted unknown phone -> 404
    const badKeyRes = await app.inject({
      method: "POST",
      url: "/api/v1/sessions/not-valid-key!!!/takeover",
      headers: { origin: ORIGIN, "content-type": "application/json", cookie },
      payload: { action: "release" },
    });
    expect(badKeyRes.statusCode).toBe(400);

    const unknownKey = encryptSessionKey("conv:does-not-exist", PRIMARY_SESSION_SECRET);
    const notFoundRes = await app.inject({
      method: "POST",
      url: `/api/v1/sessions/${unknownKey}/takeover`,
      headers: { origin: ORIGIN, "content-type": "application/json", cookie },
      payload: { action: "release" },
    });
    expect(notFoundRes.statusCode).toBe(404);

    // Previous encryption key decrypts cleanly
    const prevEncrypted = encryptSessionKey("conv:demo-unpaused-01", PREV_SESSION_SECRET);
    const prevKeyRes = await app.inject({
      method: "POST",
      url: `/api/v1/sessions/${prevEncrypted}/takeover`,
      headers: { origin: ORIGIN, "content-type": "application/json", cookie },
      payload: { action: "release" },
    });
    expect(prevKeyRes.statusCode).toBe(200);

    // GET /api/v1/sessions returns masked phone and contextData
    const sessionsRes = await app.inject({ method: "GET", url: "/api/v1/sessions", headers: { cookie } });
    expect(sessionsRes.statusCode).toBe(200);
    expect(sessionsRes.json<{ total: number }>().total).toBeGreaterThanOrEqual(3);
  });

  it("enforces MAX_DELTAS_PER_SESSION on INSERT only, allowing UPDATE release & reset", async () => {
    const cappedApp = await buildApp({ env: makeEnv({ MAX_DELTAS_PER_SESSION: "2" }) });
    await cappedApp.ready();
    try {
      const res = await initSession(cappedApp);
      const cookie = extractCookieHeader(res.headers["set-cookie"]);
      const key1 = encryptSessionKey("conv:demo-locked-45m", PRIMARY_SESSION_SECRET);
      const key2 = encryptSessionKey("conv:demo-unpaused-01", PRIMARY_SESSION_SECRET);
      const key3 = encryptSessionKey("bsuid:demo-lead-03", PRIMARY_SESSION_SECRET);

      expect(
        (
          await cappedApp.inject({
            method: "POST",
            url: `/api/v1/sessions/${key1}/takeover`,
            headers: { origin: ORIGIN, "content-type": "application/json", cookie },
            payload: { action: "extend_30m" },
          })
        ).statusCode,
      ).toBe(200);
      expect(
        (
          await cappedApp.inject({
            method: "POST",
            url: `/api/v1/sessions/${key2}/takeover`,
            headers: { origin: ORIGIN, "content-type": "application/json", cookie },
            payload: { action: "extend_30m" },
          })
        ).statusCode,
      ).toBe(200);

      // 3rd INSERT fails with 429 + Retry-After: 60
      const cappedInsert = await cappedApp.inject({
        method: "POST",
        url: `/api/v1/sessions/${key3}/takeover`,
        headers: { origin: ORIGIN, "content-type": "application/json", cookie },
        payload: { action: "extend_30m" },
      });
      expect(cappedInsert.statusCode).toBe(429);
      expect(cappedInsert.headers["retry-after"]).toBe("60");

      // UPDATE (release) on existing row still succeeds!
      const updateRelease = await cappedApp.inject({
        method: "POST",
        url: `/api/v1/sessions/${key1}/takeover`,
        headers: { origin: ORIGIN, "content-type": "application/json", cookie },
        payload: { action: "release" },
      });
      expect(updateRelease.statusCode).toBe(200);

      // Reset bypasses delta cap
      const reset = await cappedApp.inject({
        method: "POST",
        url: "/api/v1/sandbox/reset",
        headers: { origin: ORIGIN, "content-type": "application/json", cookie },
        payload: {},
      });
      expect(reset.statusCode).toBe(200);
    } finally {
      await cappedApp.close();
    }
  });

  it("prunes audit_log beyond MAX_AUDIT_LOG_PER_SESSION", async () => {
    const pruneApp = await buildApp({ env: makeEnv({ MAX_AUDIT_LOG_PER_SESSION: "3" }) });
    await pruneApp.ready();
    try {
      const res = await initSession(pruneApp);
      const cookie = extractCookieHeader(res.headers["set-cookie"]);
      const key = encryptSessionKey("conv:demo-unpaused-01", PRIMARY_SESSION_SECRET);

      for (let i = 0; i < 5; i++) {
        await pruneApp.inject({
          method: "POST",
          url: `/api/v1/sessions/${key}/takeover`,
          headers: { origin: ORIGIN, "content-type": "application/json", cookie },
          payload: { action: i % 2 === 0 ? "extend_30m" : "release" },
        });
      }
      const audit = await pruneApp.inject({ method: "GET", url: "/api/v1/audit-log", headers: { cookie } });
      expect(audit.json<{ total: number }>().total).toBe(3);
    } finally {
      await pruneApp.close();
    }
  });

  it("enforces IP hourly cap, global active session cap, dual-key cookie rotation, and CSRF guards", async () => {
    // Missing/wrong Origin -> 403
    const noOrigin = await app.inject({
      method: "POST",
      url: "/api/v1/sandbox/session",
      headers: { "content-type": "application/json" },
      payload: {},
    });
    expect(noOrigin.statusCode).toBe(403);

    const badOrigin = await app.inject({
      method: "POST",
      url: "/api/v1/sandbox/session",
      headers: { origin: "https://evil.example.com", "content-type": "application/json" },
      payload: {},
    });
    expect(badOrigin.statusCode).toBe(403);

    // Wrong Content-Type -> 415
    const badCt = await app.inject({
      method: "POST",
      url: "/api/v1/sandbox/session",
      headers: { origin: ORIGIN, "content-type": "text/plain" },
      payload: "{}",
    });
    expect(badCt.statusCode).toBe(415);

    // Dual-key cookie rotation re-signs with primary secret
    const sessionId = randomUUID();
    const expiresAt = new Date(Date.now() + 30 * 60_000);
    const ipHash = hashClientIp("127.0.0.1", IP_HASH_SECRET);
    await ownerPool.query(
      "INSERT INTO refergo_ops.demo_sessions (id, ip_hash, expires_at) VALUES ($1, $2, $3)",
      [sessionId, ipHash, expiresAt],
    );
    const prevCookieVal = signDemoCookie(sessionId, expiresAt, PREV_COOKIE_SECRET);
    const rotated = await initSession(app, "127.0.0.1", { cookie: `refergo_demo=${prevCookieVal}` });
    expect(rotated.statusCode).toBe(200);
    expect(rotated.json<{ isNew: boolean }>().isNew).toBe(false);
    const newCookie = extractCookieHeader(rotated.headers["set-cookie"]);
    expect(newCookie.slice("refergo_demo=".length)).not.toBe(prevCookieVal);
    const verifiedNew = verifyDemoCookie(newCookie.slice("refergo_demo=".length), PRIMARY_COOKIE_SECRET);
    expect(verifiedNew?.usedPreviousKey).toBe(false);

    // IP hourly limit = 2
    const ipLimitApp = await buildApp({
      env: makeEnv({ IP_SESSIONS_PER_HOUR: "2", TRUST_CLOUDFLARE_HEADERS: "true", TRUSTED_PROXY_CIDRS: "127.0.0.1/32" }),
    });
    await ipLimitApp.ready();
    try {
      expect((await initSession(ipLimitApp, "127.0.0.1", { "cf-connecting-ip": "203.0.113.10" })).statusCode).toBe(200);
      expect((await initSession(ipLimitApp, "127.0.0.1", { "cf-connecting-ip": "::ffff:203.0.113.10" })).statusCode).toBe(200);
      const third = await initSession(ipLimitApp, "127.0.0.1", { "cf-connecting-ip": "203.0.113.10" });
      expect(third.statusCode).toBe(429);
      expect(Number(third.headers["retry-after"])).toBeGreaterThanOrEqual(1);
    } finally {
      await ipLimitApp.close();
    }

    // Global cap = 4 (1 from dual-key + 2 from ipLimitApp = 3 already active) -> 4th ok, 5th 503 + Retry-After: 60
    const globalApp = await buildApp({ env: makeEnv({ GLOBAL_MAX_ACTIVE_SESSIONS: "4" }) });
    await globalApp.ready();
    try {
      expect((await initSession(globalApp, "10.0.0.1")).statusCode).toBe(200);
      const overCap = await initSession(globalApp, "10.0.0.2");
      expect(overCap.statusCode).toBe(503);
      expect(overCap.headers["retry-after"]).toBe("60");
    } finally {
      await globalApp.close();
    }
  });

  it("reaps expired demo_sessions & ip_session_limits and skips when advisory lock is held", async () => {
    const expSessionId = randomUUID();
    const liveSessionId = randomUUID();
    await ownerPool.query(
      "INSERT INTO refergo_ops.demo_sessions (id, ip_hash, expires_at) VALUES ($1, 'a', NOW() - INTERVAL '1 hour'), ($2, 'b', NOW() + INTERVAL '1 hour')",
      [expSessionId, liveSessionId],
    );
    await ownerPool.query(
      "INSERT INTO refergo_ops.ip_session_limits (ip_hash, window_start, session_count, expires_at) VALUES ('a', date_trunc('hour', NOW() - INTERVAL '2 hours'), 3, NOW() - INTERVAL '1 hour'), ('b', date_trunc('hour', NOW()), 1, NOW() + INTERVAL '1 hour')",
    );

    // Hold advisory lock on another connection -> reaper skips
    const lockClient = await ownerPool.connect();
    try {
      await lockClient.query("SELECT pg_advisory_lock($1)", [REAPER_LOCK_ID]);
      const skipped = await runExpiredSessionReaper(appPool);
      expect(skipped.skipped).toBe(true);
    } finally {
      await lockClient.query("SELECT pg_advisory_unlock($1)", [REAPER_LOCK_ID]);
      lockClient.release();
    }

    const reaped = await runExpiredSessionReaper(appPool);
    expect(reaped.skipped).toBe(false);
    expect(reaped.deletedSessions).toBe(1);
    expect(reaped.deletedIpLimits).toBe(1);

    const remainingSessions = await ownerPool.query<{ id: string }>("SELECT id FROM refergo_ops.demo_sessions");
    expect(remainingSessions.rows.map((r) => r.id)).toEqual([liveSessionId]);

    // Multi-batch drain loop (> 100 expired rows per table)
    await ownerPool.query(
      `INSERT INTO refergo_ops.demo_sessions (id, ip_hash, expires_at)
       SELECT gen_random_uuid(), 'batch', NOW() - INTERVAL '1 hour'
       FROM generate_series(1, 105)`,
    );
    await ownerPool.query(
      `INSERT INTO refergo_ops.ip_session_limits (ip_hash, window_start, session_count, expires_at)
       SELECT 'batch-' || g, date_trunc('hour', NOW() - INTERVAL '2 hours'), 1, NOW() - INTERVAL '1 hour'
       FROM generate_series(1, 105) AS g`,
    );
    const batchReaped = await runExpiredSessionReaper(appPool);
    expect(batchReaped.skipped).toBe(false);
    expect(batchReaped.deletedSessions).toBe(105);
    expect(batchReaped.deletedIpLimits).toBe(105);
  });

  it("enforces per-session @fastify/rate-limit on mutations and returns 401 on reaped cookies", async () => {
    const rlApp = await buildApp({ env: makeEnv({ RATE_LIMIT_MUTATIONS_PER_MIN: "1" }) });
    await rlApp.ready();
    try {
      const sRes = await initSession(rlApp);
      const cookie = extractCookieHeader(sRes.headers["set-cookie"]);
      const key = encryptSessionKey("conv:demo-unpaused-01", PRIMARY_SESSION_SECRET);

      const first = await rlApp.inject({
        method: "POST",
        url: `/api/v1/sessions/${key}/takeover`,
        headers: { origin: ORIGIN, "content-type": "application/json", cookie },
        payload: { action: "release" },
      });
      expect(first.statusCode).toBe(200);

      const second = await rlApp.inject({
        method: "POST",
        url: `/api/v1/sessions/${key}/takeover`,
        headers: { origin: ORIGIN, "content-type": "application/json", cookie },
        payload: { action: "release" },
      });
      expect(second.statusCode).toBe(429);
      expect(second.json<{ status: number }>().status).toBe(429);

      // Reaped/deleted session cookie returns 401
      await ownerPool.query("DELETE FROM refergo_ops.demo_sessions");
      const afterReap = await rlApp.inject({ method: "GET", url: "/api/v1/overview", headers: { cookie } });
      expect(afterReap.statusCode).toBe(401);
    } finally {
      await rlApp.close();
    }
  });

  it("enforces p1_app read-only refergo_bot, denies chat histories & audit_log UPDATE", async () => {
    await expect(appPool.query("DELETE FROM refergo_bot.orders")).rejects.toThrow(/permission denied/i);
    await expect(
      appPool.query("SELECT * FROM public.refergo_bot_ai_chat_histories LIMIT 1"),
    ).rejects.toThrow(/permission denied/i);
    await expect(appPool.query("UPDATE refergo_ops.audit_log SET action = 'X'")).rejects.toThrow(
      /permission denied/i,
    );
  });

  it("covers IP normalization, CIDR matching, cookie verification, and session-key helpers", () => {
    expect(getCookieName("host_secure")).toBe("__Host-refergo_demo");
    expect(getCookieName("local_dev")).toBe("refergo_demo");
    expect(normalizeIpForLimit("::ffff:192.0.2.5")).toBe("192.0.2.5");
    expect(normalizeIpForLimit("0:0:0:0:0:ffff:c000:0205")).toBe("192.0.2.5");
    expect(normalizeIpForLimit("2001:db8:abcd:12::1")).toBe("2001:0db8:abcd:0012::/64");
    expect(normalizeIpForLimit("2001:db8:abcd:12:ff::9")).toBe("2001:0db8:abcd:0012::/64");
    expect(isIpInCidr("10.0.1.5", "10.0.1.0/24")).toBe(true);
    expect(isIpInCidr("10.0.2.5", "10.0.1.0/24")).toBe(false);
    expect(isIpInCidr("10.0.2.5", "0.0.0.0/0")).toBe(true);
    expect(isIpInCidr("2001:db8::1", "2001:db8::/32")).toBe(true);
    expect(isIpInCidr("2001:db8::1", "::/0")).toBe(true);
    expect(isIpInCidr("2001:db8::1", "10.0.0.0/8")).toBe(false);
    expect(isIpInCidr("2001:db8::1", "2001::db8::1/64")).toBe(false);
    expect(isIpInCidr("2001:0db8:0000:0000:0000:0000:0000:0001", "2001:db8::/32")).toBe(true);
    expect(isIpInCidr("2001:db8::1", "not-an-ip/32")).toBe(false);
    expect(normalizeIpForLimit("2001:db8::ffff:192.0.2.5")).toBe("2001:0db8:0000:0000::/64");
    expect(normalizeIpForLimit("invalid-ip")).toBe("invalid-ip");
    expect(isIpInCidrs("::ffff:127.0.0.1", ["127.0.0.1/32"])).toBe(true);
    expect(isIpInCidrs(undefined, ["127.0.0.1/32"])).toBe(false);
    expect(isIpInCidr("127.0.0.1", "invalid")).toBe(false);
    expect(remainingUtcHourSeconds(new Date("2026-12-27T10:59:30.000Z"))).toBe(30);

    // Array CF-Connecting-IP from trusted peer is accepted; non-IP falls back
    expect(
      extractClientIp(
        {
          headers: { "cf-connecting-ip": ["203.0.113.42", "198.51.100.1"] },
          socket: { remoteAddress: "10.0.1.5" },
          ip: "10.0.1.5",
        } as never,
        { TRUST_CLOUDFLARE_HEADERS: true, TRUSTED_PROXY_CIDRS: ["10.0.1.0/24"] },
      ),
    ).toBe("203.0.113.42");
    expect(
      extractClientIp(
        {
          headers: { "cf-connecting-ip": "not-an-ip" },
          socket: { remoteAddress: "10.0.1.5" },
          ip: "10.0.1.5",
        } as never,
        { TRUST_CLOUDFLARE_HEADERS: true, TRUSTED_PROXY_CIDRS: ["10.0.1.0/24"] },
      ),
    ).toBe("10.0.1.5");
    expect(normalizeIpForLimit("fe80::1%eth0")).toBe("fe80:0000:0000:0000::/64");
    expect(normalizeIpForLimit("2001:db8:1:2::3::4")).toBe("2001:db8:1:2::3::4");
    expect(normalizeIpForLimit("1:2:3:4:5:6:7")).toBe("1:2:3:4:5:6:7");
    expect(isIpInCidr("2001:db8::1", "2001:db8:1:2:3:4:5:6:7/64")).toBe(false);
    expect(isIpInCidr("2001:db8::ffff:1.2.3.4", "2001:db8::/32")).toBe(true);
    expect(isIpInCidr("2001:db8::ffff:999.2.3.4", "2001:db8::/32")).toBe(false);
    expect(isIpInCidr("2001:db8::1", "2001:db8:1:2:3:4:5:6:7:8/64")).toBe(false);
    expect(extractClientIp({ headers: {}, socket: {}, ip: "" } as never, { TRUST_CLOUDFLARE_HEADERS: false, TRUSTED_PROXY_CIDRS: ["127.0.0.1/32"] })).toBe("127.0.0.1");

    // Untrusted peer spoofing CF-Connecting-IP is ignored
    const spoofed = extractClientIp(
      {
        headers: { "cf-connecting-ip": "1.2.3.4" },
        socket: { remoteAddress: "198.51.100.99" },
        ip: "198.51.100.99",
      } as never,
      { TRUST_CLOUDFLARE_HEADERS: true, TRUSTED_PROXY_CIDRS: ["10.0.1.0/24"] },
    );
    expect(spoofed).toBe("198.51.100.99");

    // Cookie verification rejects malformed / expired / tampered values
    expect(verifyDemoCookie(undefined, PRIMARY_COOKIE_SECRET)).toBeNull();
    expect(verifyDemoCookie("bad", PRIMARY_COOKIE_SECRET)).toBeNull();
    expect(verifyDemoCookie("not-a-uuid.9999999999.abc", PRIMARY_COOKIE_SECRET)).toBeNull();
    const expiredCookie = signDemoCookie(randomUUID(), new Date(Date.now() - 10_000), PRIMARY_COOKIE_SECRET);
    expect(verifyDemoCookie(expiredCookie, PRIMARY_COOKIE_SECRET)).toBeNull();
    const validCookie = signDemoCookie(randomUUID(), new Date(Date.now() + 60_000), PRIMARY_COOKIE_SECRET);
    expect(verifyDemoCookie(`${validCookie}x`, PRIMARY_COOKIE_SECRET)).toBeNull();

    // Session key error branches
    expect(() => decryptSessionKey("!!!", PRIMARY_SESSION_SECRET)).toThrow();
    expect(() => decryptSessionKey("AAAA", PRIMARY_SESSION_SECRET)).toThrow();
    const ct = encryptSessionKey("conv:test", PRIMARY_SESSION_SECRET);
    expect(() => decryptSessionKey(ct, PREV_SESSION_SECRET)).toThrow();
  });
});
