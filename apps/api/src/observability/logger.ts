import { randomUUID } from "node:crypto";
import type { FastifyReply, FastifyRequest } from "fastify";
import type { LoggerOptions } from "pino";

export const REQUEST_ID_REGEX = /^[A-Za-z0-9._-]{1,64}$/;

export const PINO_REDACT_PATHS: readonly string[] = [
  "req.headers.cookie",
  "res.headers['set-cookie']",
  "req.headers['cf-connecting-ip']",
  "req.headers['x-forwarded-for']",
  "req.headers.authorization",
  "req.params.sessionKey",
  "*.dni",
  "*.*.dni",
  "*.customer_phone",
  "*.recipient_phone",
  "*.phone_number",
  "*.customerPhone",
  "*.recipientPhone",
  "*.phoneNumber",
];

const SENSITIVE_QUERY_KEYS = new Set([
  "dni",
  "phone",
  "phone_number",
  "phonenumber",
  "customer_phone",
  "customerphone",
  "recipient_phone",
  "recipientphone",
  "sessionkey",
  "token",
  "secret",
  "authorization",
  "cookie",
  "key",
]);

export function resolveRequestId(headerValue: string | string[] | undefined): string {
  const candidate = Array.isArray(headerValue) ? headerValue[0] : headerValue;
  if (typeof candidate === "string" && REQUEST_ID_REGEX.test(candidate)) {
    return candidate;
  }
  return randomUUID();
}

export function scrubUrl(rawUrl: string): string {
  const queryIndex = rawUrl.indexOf("?");
  const pathname = queryIndex === -1 ? rawUrl : rawUrl.slice(0, queryIndex);
  const queryString = queryIndex === -1 ? "" : rawUrl.slice(queryIndex + 1);

  const scrubbedPath = pathname.replace(/(\/sessions\/)[^/?#]+/g, "$1[REDACTED]");

  if (!queryString) {
    return scrubbedPath;
  }

  const params = new URLSearchParams(queryString);
  const scrubbedParts: string[] = [];
  for (const [k, v] of params.entries()) {
    if (SENSITIVE_QUERY_KEYS.has(k.toLowerCase())) {
      scrubbedParts.push(`${encodeURIComponent(k)}=[REDACTED]`);
    } else {
      scrubbedParts.push(`${encodeURIComponent(k)}=${encodeURIComponent(v)}`);
    }
  }
  return `${scrubbedPath}?${scrubbedParts.join("&")}`;
}

export function buildLoggerOptions(options?: {
  level?: string;
  stream?: NodeJS.WritableStream;
}): LoggerOptions {
  return {
    level: options?.level ?? "info",
    redact: {
      paths: [...PINO_REDACT_PATHS],
      censor: "[REDACTED]",
    },
    serializers: {
      req(request: FastifyRequest) {
        return {
          method: request.method,
          url: scrubUrl(request.url),
          headers: request.headers,
          params: request.params,
          remoteAddress: request.socket?.remoteAddress,
        };
      },
      res(reply: FastifyReply) {
        return {
          statusCode: reply.statusCode,
          headers: typeof reply.getHeaders === "function" ? reply.getHeaders() : {},
        };
      },
    },
  };
}
