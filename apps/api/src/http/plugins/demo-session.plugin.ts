import { createHmac, timingSafeEqual } from "node:crypto";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import fp from "fastify-plugin";
import type pg from "pg";
import type { AppEnv } from "../../config/env.js";
import { AppHttpError, forbidden, PROBLEM_BASE, tooManyRequests, unauthorized } from "../errors.js";

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const BASE64URL_REGEX = /^[A-Za-z0-9_-]+$/;
const MUTATING_METHODS = new Set(["POST", "PATCH", "PUT", "DELETE"]);

export function getCookieName(cookieMode: AppEnv["COOKIE_MODE"]): string {
  return cookieMode === "host_secure" ? "__Host-refergo_demo" : "refergo_demo";
}

function computeSignature(payload: string, secretHex: string): string {
  return createHmac("sha256", Buffer.from(secretHex, "hex")).update(payload).digest("base64url");
}

function safeEqualStrings(a: string, b: string): boolean {
  const bufA = Buffer.from(a, "utf8");
  const bufB = Buffer.from(b, "utf8");
  if (bufA.length !== bufB.length) {
    return false;
  }
  return timingSafeEqual(bufA, bufB);
}

export function signDemoCookie(sessionId: string, expiresAt: Date, secretHex: string): string {
  const expSeconds = Math.floor(expiresAt.getTime() / 1000);
  const payload = `${sessionId}.${expSeconds}`;
  const sig = computeSignature(payload, secretHex);
  return `${payload}.${sig}`;
}

export interface VerifiedCookie {
  sessionId: string;
  expiresAtUnix: number;
  usedPreviousKey: boolean;
}

export function verifyDemoCookie(
  rawValue: string | undefined,
  primarySecretHex: string,
  previousSecretHex?: string,
  nowUnix: number = Math.floor(Date.now() / 1000),
): VerifiedCookie | null {
  if (!rawValue) {
    return null;
  }
  const parts = rawValue.split(".");
  if (parts.length !== 3) {
    return null;
  }
  const sessionId = parts[0] ?? "";
  const expRaw = parts[1] ?? "";
  const sig = parts[2] ?? "";

  if (!UUID_REGEX.test(sessionId) || !/^\d+$/.test(expRaw) || !BASE64URL_REGEX.test(sig)) {
    return null;
  }
  const expiresAtUnix = Number(expRaw);
  if (!Number.isSafeInteger(expiresAtUnix) || expiresAtUnix <= nowUnix) {
    return null;
  }

  const payload = `${sessionId}.${expRaw}`;
  const primarySig = computeSignature(payload, primarySecretHex);
  if (safeEqualStrings(sig, primarySig)) {
    return { sessionId, expiresAtUnix, usedPreviousKey: false };
  }
  if (previousSecretHex) {
    const prevSig = computeSignature(payload, previousSecretHex);
    if (safeEqualStrings(sig, prevSig)) {
      return { sessionId, expiresAtUnix, usedPreviousKey: true };
    }
  }
  return null;
}

export function setDemoCookie(
  reply: FastifyReply,
  env: Pick<AppEnv, "COOKIE_MODE" | "DEMO_COOKIE_SECRET">,
  sessionId: string,
  expiresAt: Date,
): void {
  const cookieName = getCookieName(env.COOKIE_MODE);
  const value = signDemoCookie(sessionId, expiresAt, env.DEMO_COOKIE_SECRET);
  reply.setCookie(cookieName, value, {
    path: "/",
    httpOnly: true,
    sameSite: "lax",
    secure: env.COOKIE_MODE === "host_secure",
    expires: expiresAt,
  });
}

export function assertCsrfHeaders(request: FastifyRequest, expectedOrigin: string): void {
  const originHeader = request.headers["origin"];
  const origin = Array.isArray(originHeader) ? originHeader[0] : originHeader;
  if (!origin || origin !== expectedOrigin) {
    throw forbidden("Missing or invalid Origin header.");
  }

  const contentTypeHeader = request.headers["content-type"];
  const contentType = Array.isArray(contentTypeHeader) ? contentTypeHeader[0] : contentTypeHeader;
  if (!contentType || !contentType.toLowerCase().trim().startsWith("application/json")) {
    throw new AppHttpError({
      type: `${PROBLEM_BASE}/unsupported-media-type`,
      title: "Unsupported Media Type",
      status: 415,
      detail: "Content-Type must be application/json.",
    });
  }
}

export async function lockDemoSession(
  client: pg.PoolClient,
  demoSessionId: string,
): Promise<{ id: string; expiresAt: Date }> {
  const res = await client.query<{ id: string; expires_at: Date }>(
    `SELECT id, expires_at
     FROM refergo_ops.demo_sessions
     WHERE id = $1 AND expires_at > NOW()
     FOR UPDATE`,
    [demoSessionId],
  );
  const row = res.rows[0];
  if (!row) {
    throw unauthorized("Demo session expired or does not exist.");
  }
  return { id: row.id, expiresAt: row.expires_at };
}

export async function countSessionDeltas(
  client: pg.PoolClient,
  demoSessionId: string,
): Promise<number> {
  const res = await client.query<{ total: number }>(
    `SELECT (
       (SELECT COUNT(*)::int FROM refergo_ops.session_takeover_overrides WHERE demo_session_id = $1) +
       (SELECT COUNT(*)::int FROM refergo_ops.escalation_triage_overrides WHERE demo_session_id = $1) +
       (SELECT COUNT(*)::int FROM refergo_ops.delivery_resolution_overrides WHERE demo_session_id = $1)
     )::int AS total`,
    [demoSessionId],
  );
  return res.rows[0]?.total ?? 0;
}

export async function enforceDeltaInsertCap(
  client: pg.PoolClient,
  demoSessionId: string,
  maxDeltas: number,
): Promise<void> {
  const current = await countSessionDeltas(client, demoSessionId);
  if (current >= maxDeltas) {
    throw tooManyRequests(
      `Session delta quota (${maxDeltas}) reached. Reset workspace to continue creating new overrides.`,
      60,
    );
  }
}

export const AUDIT_ACTIONS = [
  "ESCALATION_TRIAGED",
  "TAKEOVER_EXTENDED",
  "TAKEOVER_RELEASED",
  "DELIVERY_RESOLVED",
  "PAYMENT_VERIFIED",
  "PAYMENT_REJECTED_FRAUD",
] as const;

export type AuditAction = (typeof AUDIT_ACTIONS)[number];

export const AUDIT_ENTITY_TYPES = [
  "escalation",
  "session",
  "failed_delivery",
  "payment_review",
] as const;

export type AuditEntityType = (typeof AUDIT_ENTITY_TYPES)[number];

export interface AuditState {
  status?: string | undefined;
  resolved?: boolean | undefined;
  effectiveLockUntil?: string | null | undefined;
  overrideKind?: "EXTEND" | "RELEASE" | null | undefined;
  resolutionNote?: string | null | undefined;
  rejectionReason?: string | null | undefined;
  version?: number | undefined;
}

export async function appendAuditLog(
  client: pg.PoolClient,
  entry: {
    demoSessionId: string;
    requestId: string;
    action: AuditAction;
    entityType: AuditEntityType;
    entityId: string;
    beforeState: AuditState | null;
    afterState: AuditState | null;
  },
  maxRowsPerSession: number,
): Promise<void> {
  await client.query(
    `INSERT INTO refergo_ops.audit_log
       (demo_session_id, request_id, action, entity_type, entity_id, before_state, after_state, created_at)
     VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7::jsonb, NOW())`,
    [
      entry.demoSessionId,
      entry.requestId,
      entry.action,
      entry.entityType,
      entry.entityId,
      entry.beforeState ? JSON.stringify(entry.beforeState) : null,
      entry.afterState ? JSON.stringify(entry.afterState) : null,
    ],
  );

  await client.query(
    `DELETE FROM refergo_ops.audit_log
     WHERE demo_session_id = $1
       AND id IN (
         SELECT id FROM refergo_ops.audit_log
         WHERE demo_session_id = $1
         ORDER BY id DESC
         OFFSET $2
       )`,
    [entry.demoSessionId, maxRowsPerSession],
  );
}

declare module "fastify" {
  interface FastifyInstance {
    appEnv: AppEnv;
    requireDemoSession: (request: FastifyRequest, reply: FastifyReply) => Promise<void>;
  }
  interface FastifyRequest {
    demoSessionId: string | undefined;
    demoSessionExpiresAt: Date | undefined;
    demoSessionUsedPrevKey: boolean;
  }
}

export interface DemoSessionPluginOptions {
  env: AppEnv;
}

export const demoSessionPlugin = fp<DemoSessionPluginOptions>(
  async function demoSessionPluginImpl(
    fastify: FastifyInstance,
    options: DemoSessionPluginOptions,
  ): Promise<void> {
    const { env } = options;

    fastify.decorate("appEnv", env);
    fastify.decorateRequest("demoSessionId", undefined);
    fastify.decorateRequest("demoSessionExpiresAt", undefined);
    fastify.decorateRequest("demoSessionUsedPrevKey", false);

    fastify.addHook("onRequest", async (request) => {
      if (MUTATING_METHODS.has(request.method) && request.url.startsWith("/api/v1/")) {
        assertCsrfHeaders(request, env.CORS_ORIGIN);
      }
    });

    fastify.decorate("requireDemoSession", async function requireDemoSession(request: FastifyRequest) {
      const cookieName = getCookieName(env.COOKIE_MODE);
      const rawCookie = request.cookies?.[cookieName];
      const verified = verifyDemoCookie(
        rawCookie,
        env.DEMO_COOKIE_SECRET,
        env.DEMO_COOKIE_SECRET_PREVIOUS,
      );
      if (!verified) {
        throw unauthorized("A valid demo session cookie is required.");
      }

      if (!fastify.pgPool) {
        throw unauthorized("Database pool unavailable.");
      }

      const dbRes = await fastify.pgPool.query<{ id: string; expires_at: Date }>(
        `SELECT id, expires_at
         FROM refergo_ops.demo_sessions
         WHERE id = $1 AND expires_at > NOW()`,
        [verified.sessionId],
      );
      const row = dbRes.rows[0];
      if (!row) {
        throw unauthorized("Demo session expired or was reaped.");
      }

      request.demoSessionId = row.id;
      request.demoSessionExpiresAt = row.expires_at;
      request.demoSessionUsedPrevKey = verified.usedPreviousKey;
    });
  },
  { name: "demo-session-plugin", dependencies: ["db-plugin"] },
);
