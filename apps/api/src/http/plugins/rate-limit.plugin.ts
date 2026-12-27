import { createHmac } from "node:crypto";
import { isIP } from "node:net";
import rateLimit from "@fastify/rate-limit";
import type { FastifyInstance, FastifyRequest } from "fastify";
import fp from "fastify-plugin";
import type pg from "pg";
import type { AppEnv } from "../../config/env.js";
import { serviceUnavailable, tooManyRequests } from "../errors.js";

export const GLOBAL_SESSION_LOCK_ID = 71001;

function ipv4ToInt(ip: string): number {
  const parts = ip.split(".").map(Number);
  return (
    (((parts[0] ?? 0) << 24) >>> 0) +
    (((parts[1] ?? 0) << 16) >>> 0) +
    (((parts[2] ?? 0) << 8) >>> 0) +
    ((parts[3] ?? 0) >>> 0)
  );
}

function expandIpv6(ip: string): string[] | null {
  let working = ip.toLowerCase();
  const zoneIdx = working.indexOf("%");
  if (zoneIdx !== -1) {
    working = working.slice(0, zoneIdx);
  }
  const lastColon = working.lastIndexOf(":");
  if (lastColon !== -1 && working.includes(".")) {
    const v4Part = working.slice(lastColon + 1);
    if (isIP(v4Part) !== 4) {
      return null;
    }
    const octets = v4Part.split(".").map(Number);
    const high = (((octets[0] ?? 0) << 8) | (octets[1] ?? 0)).toString(16);
    const low = (((octets[2] ?? 0) << 8) | (octets[3] ?? 0)).toString(16);
    working = `${working.slice(0, lastColon + 1)}${high}:${low}`;
  }

  const halves = working.split("::");
  if (halves.length > 2) {
    return null;
  }

  if (halves.length === 2) {
    const left = halves[0] ? halves[0].split(":").filter(Boolean) : [];
    const right = halves[1] ? halves[1].split(":").filter(Boolean) : [];
    const missing = 8 - left.length - right.length;
    if (missing < 0) {
      return null;
    }
    return [...left, ...Array<string>(missing).fill("0"), ...right].map((g) =>
      g.padStart(4, "0"),
    );
  }

  const groups = working.split(":");
  if (groups.length !== 8) {
    return null;
  }
  return groups.map((g) => g.padStart(4, "0"));
}

function ipv6ToBigInt(ip: string): bigint | null {
  const groups = expandIpv6(ip);
  if (!groups) {
    return null;
  }
  let result = 0n;
  for (const g of groups) {
    result = (result << 16n) | BigInt(parseInt(g, 16));
  }
  return result;
}

export function isIpInCidr(rawIp: string, cidr: string): boolean {
  const [rawNet, rawPrefix] = cidr.split("/");
  if (!rawNet || rawPrefix === undefined) {
    return false;
  }
  const prefix = Number(rawPrefix);
  const ip = rawIp.startsWith("::ffff:") && isIP(rawIp.slice(7)) === 4 ? rawIp.slice(7) : rawIp;
  const ipVer = isIP(ip);
  const netVer = isIP(rawNet);

  if (ipVer === 4 && netVer === 4) {
    if (prefix === 0) return true;
    const mask = (~0 << (32 - prefix)) >>> 0;
    return (ipv4ToInt(ip) & mask) === (ipv4ToInt(rawNet) & mask);
  }

  if (ipVer === 6 && netVer === 6) {
    const ipVal = ipv6ToBigInt(ip);
    const netVal = ipv6ToBigInt(rawNet);
    if (ipVal === null || netVal === null) return false;
    if (prefix === 0) return true;
    const shift = BigInt(128 - prefix);
    return ipVal >> shift === netVal >> shift;
  }

  return false;
}

export function isIpInCidrs(rawIp: string | undefined, cidrs: readonly string[]): boolean {
  if (!rawIp) {
    return false;
  }
  return cidrs.some((cidr) => isIpInCidr(rawIp, cidr));
}

export function normalizeIpForLimit(rawIp: string): string {
  const trimmed = rawIp.trim().toLowerCase();
  if (trimmed.startsWith("::ffff:")) {
    const mapped = trimmed.slice(7);
    if (isIP(mapped) === 4) {
      return mapped;
    }
  }
  if (isIP(trimmed) === 4) {
    return trimmed;
  }
  const groups = expandIpv6(trimmed);
  if (groups) {
    // Check IPv4-mapped IPv6 in expanded form: 0000:0000:0000:0000:0000:ffff:xxxx:xxxx
    if (
      groups[0] === "0000" &&
      groups[1] === "0000" &&
      groups[2] === "0000" &&
      groups[3] === "0000" &&
      groups[4] === "0000" &&
      groups[5] === "ffff"
    ) {
      const high = parseInt(groups[6] ?? "0", 16);
      const low = parseInt(groups[7] ?? "0", 16);
      return `${(high >> 8) & 0xff}.${high & 0xff}.${(low >> 8) & 0xff}.${low & 0xff}`;
    }
    // Canonical IPv6 /64 prefix
    return `${groups[0]}:${groups[1]}:${groups[2]}:${groups[3]}::/64`;
  }
  return trimmed;
}

export function extractClientIp(
  request: FastifyRequest,
  env: Pick<AppEnv, "TRUST_CLOUDFLARE_HEADERS" | "TRUSTED_PROXY_CIDRS">,
): string {
  if (
    env.TRUST_CLOUDFLARE_HEADERS &&
    isIpInCidrs(request.socket?.remoteAddress, env.TRUSTED_PROXY_CIDRS)
  ) {
    const cfHeader = request.headers["cf-connecting-ip"];
    const candidate = Array.isArray(cfHeader) ? cfHeader[0] : cfHeader;
    if (typeof candidate === "string" && candidate.trim() !== "") {
      const trimmed = candidate.trim();
      if (isIP(trimmed) !== 0) {
        return trimmed;
      }
    }
  }
  return request.ip || request.socket?.remoteAddress || "127.0.0.1";
}

export function hashClientIp(rawIp: string, secretHex: string): string {
  const normalized = normalizeIpForLimit(rawIp);
  return createHmac("sha256", Buffer.from(secretHex, "hex")).update(normalized).digest("hex");
}

export function remainingUtcHourSeconds(now: Date = new Date()): number {
  const nextHourUtc = Date.UTC(
    now.getUTCFullYear(),
    now.getUTCMonth(),
    now.getUTCDate(),
    now.getUTCHours() + 1,
    0,
    0,
    0,
  );
  return Math.max(1, Math.ceil((nextHourUtc - now.getTime()) / 1000));
}

export async function enforceSessionCreationLimits(
  client: pg.PoolClient,
  ipHash: string,
  env: Pick<AppEnv, "GLOBAL_MAX_ACTIVE_SESSIONS" | "IP_SESSIONS_PER_HOUR">,
): Promise<void> {
  await client.query("SELECT pg_advisory_xact_lock($1)", [GLOBAL_SESSION_LOCK_ID]);

  const activeResult = await client.query<{ active_count: number }>(
    "SELECT COUNT(*)::int AS active_count FROM refergo_ops.demo_sessions WHERE expires_at > NOW()",
  );
  const activeCount = activeResult.rows[0]?.active_count ?? 0;
  if (activeCount >= env.GLOBAL_MAX_ACTIVE_SESSIONS) {
    throw serviceUnavailable(
      "Active demo session capacity reached. Please retry in a moment.",
      60,
    );
  }

  const limitResult = await client.query<{ session_count: number }>(
    `INSERT INTO refergo_ops.ip_session_limits (ip_hash, window_start, session_count, expires_at)
     VALUES ($1, date_trunc('hour', NOW()), 1, date_trunc('hour', NOW()) + INTERVAL '1 hour')
     ON CONFLICT (ip_hash, window_start)
     DO UPDATE SET session_count = ip_session_limits.session_count + 1
     RETURNING session_count`,
    [ipHash],
  );
  const count = limitResult.rows[0]?.session_count ?? 1;
  if (count > env.IP_SESSIONS_PER_HOUR) {
    throw tooManyRequests(
      "Hourly demo session creation limit reached for this network.",
      remainingUtcHourSeconds(),
    );
  }
}

export interface RateLimitPluginOptions {
  env: AppEnv;
}

export const rateLimitPlugin = fp<RateLimitPluginOptions>(
  async function rateLimitPluginImpl(
    fastify: FastifyInstance,
    options: RateLimitPluginOptions,
  ): Promise<void> {
    await fastify.register(rateLimit, {
      global: false,
      max: options.env.RATE_LIMIT_MUTATIONS_PER_MIN,
      timeWindow: "1 minute",
      keyGenerator(request) {
        if (request.demoSessionId) {
          return `session:${request.demoSessionId}`;
        }
        const ip = extractClientIp(request, options.env);
        return `ip:${hashClientIp(ip, options.env.IP_HASH_SECRET)}`;
      },
      addHeadersOnExceeding: {
        "x-ratelimit-limit": true,
        "x-ratelimit-remaining": true,
        "x-ratelimit-reset": true,
      },
      addHeaders: {
        "x-ratelimit-limit": true,
        "x-ratelimit-remaining": true,
        "x-ratelimit-reset": true,
        "retry-after": true,
      },
    });
  },
  { name: "rate-limit-plugin" },
);
