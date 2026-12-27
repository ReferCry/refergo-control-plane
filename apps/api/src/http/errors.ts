import type { FastifyError, FastifyInstance, FastifyReply } from "fastify";
import fp from "fastify-plugin";
import { hasZodFastifySchemaValidationErrors } from "fastify-type-provider-zod";
import { z } from "zod";

export const PROBLEM_CONTENT_TYPE = "application/problem+json";

export const problemDetailsSchema = z.object({
  type: z.string(),
  title: z.string(),
  status: z.number().int(),
  detail: z.string(),
  requestId: z.string(),
});

export type ProblemDetails = z.output<typeof problemDetailsSchema>;

export interface ProblemInput {
  type: string;
  title: string;
  status: number;
  detail: string;
  retryAfter?: number | undefined;
}

export class AppHttpError extends Error {
  public readonly statusCode: number;
  public readonly type: string;
  public readonly title: string;
  public readonly detail: string;
  public readonly retryAfter: number | undefined;

  constructor(input: ProblemInput) {
    super(input.detail);
    this.name = "AppHttpError";
    this.statusCode = input.status;
    this.type = input.type;
    this.title = input.title;
    this.detail = input.detail;
    this.retryAfter = input.retryAfter;
  }
}

export function extractPgCode(err: unknown): string | undefined {
  if (!err || typeof err !== "object") {
    return undefined;
  }
  const record = err as { code?: unknown; cause?: unknown };
  if (typeof record.code === "string") {
    return record.code;
  }
  if (record.cause && typeof record.cause === "object") {
    const causeCode = (record.cause as { code?: unknown }).code;
    if (typeof causeCode === "string") {
      return causeCode;
    }
  }
  return undefined;
}

export function sendProblem(
  reply: FastifyReply,
  requestId: string,
  input: ProblemInput,
): FastifyReply {
  if (input.retryAfter !== undefined) {
    reply.header("Retry-After", String(input.retryAfter));
  }
  reply.header("content-type", PROBLEM_CONTENT_TYPE);
  return reply.code(input.status).send({
    type: input.type,
    title: input.title,
    status: input.status,
    detail: input.detail,
    requestId,
  });
}

export const PROBLEM_BASE = "https://refergo-ops.refer-pc.dev/problems";

export function badRequest(detail: string): AppHttpError {
  return new AppHttpError({
    type: `${PROBLEM_BASE}/bad-request`,
    title: "Bad Request",
    status: 400,
    detail,
  });
}

export function unauthorized(detail: string): AppHttpError {
  return new AppHttpError({
    type: `${PROBLEM_BASE}/unauthorized`,
    title: "Unauthorized",
    status: 401,
    detail,
  });
}

export function forbidden(detail: string): AppHttpError {
  return new AppHttpError({
    type: `${PROBLEM_BASE}/forbidden`,
    title: "Forbidden",
    status: 403,
    detail,
  });
}

export function notFound(detail: string): AppHttpError {
  return new AppHttpError({
    type: `${PROBLEM_BASE}/not-found`,
    title: "Not Found",
    status: 404,
    detail,
  });
}

export function conflict(detail: string): AppHttpError {
  return new AppHttpError({
    type: `${PROBLEM_BASE}/conflict`,
    title: "Conflict",
    status: 409,
    detail,
  });
}

export function tooManyRequests(detail: string, retryAfter: number): AppHttpError {
  return new AppHttpError({
    type: `${PROBLEM_BASE}/too-many-requests`,
    title: "Too Many Requests",
    status: 429,
    detail,
    retryAfter,
  });
}

export function serviceUnavailable(detail: string, retryAfter = 15): AppHttpError {
  return new AppHttpError({
    type: `${PROBLEM_BASE}/service-unavailable`,
    title: "Service Unavailable",
    status: 503,
    detail,
    retryAfter,
  });
}

export const errorHandlerPlugin = fp(
  async function errorHandler(fastify: FastifyInstance): Promise<void> {
    fastify.setNotFoundHandler((request, reply) => {
      return sendProblem(reply, request.id, {
        type: `${PROBLEM_BASE}/not-found`,
        title: "Not Found",
        status: 404,
        detail: `Route ${request.method} ${request.url.split("?")[0] ?? ""} was not found.`,
      });
    });

    fastify.setErrorHandler((error: FastifyError | Error, request, reply) => {
      if (error instanceof AppHttpError) {
        return sendProblem(reply, request.id, {
          type: error.type,
          title: error.title,
          status: error.statusCode,
          detail: error.detail,
          retryAfter: error.retryAfter,
        });
      }

      const pgCode = extractPgCode(error);
      if (pgCode === "55P03" || pgCode === "57014") {
        request.log.warn({ err: error, pgCode }, "Database timeout mapped to 503");
        return sendProblem(reply, request.id, {
          type: `${PROBLEM_BASE}/service-unavailable`,
          title: "Service Unavailable",
          status: 503,
          detail:
            pgCode === "55P03"
              ? "Database lock acquisition timed out. Please retry shortly."
              : "Database query timed out. Please retry shortly.",
          retryAfter: 15,
        });
      }

      if (hasZodFastifySchemaValidationErrors(error)) {
        const message = error.validation
          .map((v) => `${v.instancePath || "input"}: ${v.message ?? "invalid"}`)
          .join("; ");
        return sendProblem(reply, request.id, {
          type: `${PROBLEM_BASE}/bad-request`,
          title: "Bad Request",
          status: 400,
          detail: message || "Request validation failed.",
        });
      }

      const fastifyErr = error as FastifyError;
      if (fastifyErr.statusCode === 429) {
        const existingRetryAfter = reply.getHeader("retry-after");
        const retrySeconds =
          typeof existingRetryAfter === "string" || typeof existingRetryAfter === "number"
            ? Math.max(1, Number(existingRetryAfter) || 60)
            : 60;
        return sendProblem(reply, request.id, {
          type: `${PROBLEM_BASE}/too-many-requests`,
          title: "Too Many Requests",
          status: 429,
          detail: "Rate limit exceeded. Please retry later.",
          retryAfter: retrySeconds,
        });
      }

      if (
        typeof fastifyErr.statusCode === "number" &&
        fastifyErr.statusCode >= 400 &&
        fastifyErr.statusCode < 500
      ) {
        return sendProblem(reply, request.id, {
          type: `${PROBLEM_BASE}/client-error`,
          title: fastifyErr.statusCode === 415 ? "Unsupported Media Type" : "Bad Request",
          status: fastifyErr.statusCode,
          detail: fastifyErr.message || "Request could not be processed.",
        });
      }

      request.log.error({ err: error }, "Unhandled server error");
      return sendProblem(reply, request.id, {
        type: `${PROBLEM_BASE}/internal-error`,
        title: "Internal Server Error",
        status: 500,
        detail: "An unexpected error occurred.",
      });
    });
  },
  { name: "error-handler" },
);
