import cookie from "@fastify/cookie";
import cors from "@fastify/cors";
import swagger from "@fastify/swagger";
import Fastify, { type FastifyInstance } from "fastify";
import {
  jsonSchemaTransform,
  jsonSchemaTransformObject,
  serializerCompiler,
  validatorCompiler,
} from "fastify-type-provider-zod";
import { createOpenApiStubEnv, type AppEnv } from "../config/env.js";
import { healthRoutes } from "../observability/health.routes.js";
import { buildLoggerOptions, resolveRequestId } from "../observability/logger.js";
import { agenciesRoutes } from "../modules/agencies/agencies.routes.js";
import { auditLogRoutes } from "../modules/audit-log/audit-log.routes.js";
import { escalationsRoutes } from "../modules/escalations/escalations.routes.js";
import { failedDeliveriesRoutes } from "../modules/failed-deliveries/failed-deliveries.routes.js";
import { ordersRoutes } from "../modules/orders/orders.routes.js";
import { overviewRoutes } from "../modules/overview/overview.routes.js";
import { paymentReviewsRoutes } from "../modules/payment-reviews/payment-reviews.routes.js";
import { sandboxRoutes } from "../modules/sandbox/sandbox.routes.js";
import { sessionsRoutes } from "../modules/sessions/sessions.routes.js";
import { errorHandlerPlugin } from "./errors.js";
import { dbPlugin } from "./plugins/db.plugin.js";
import { demoSessionPlugin } from "./plugins/demo-session.plugin.js";
import { rateLimitPlugin } from "./plugins/rate-limit.plugin.js";

const PROBLEM_DETAILS_REF = { $ref: "#/components/schemas/ProblemDetails" };

const PROBLEM_DETAILS_COMPONENT_SCHEMA = {
  type: "object",
  properties: {
    type: { type: "string" },
    title: { type: "string" },
    status: { type: "integer" },
    detail: { type: "string" },
    requestId: { type: "string" },
  },
  required: ["type", "title", "status", "detail", "requestId"],
  additionalProperties: false,
};

function isErrorStatusCode(status: string): boolean {
  return /^[45]\d{2}$/.test(status);
}

function normalizeOpenApiProblemResponses(
  doc: Record<string, unknown>,
): Record<string, unknown> {
  const components = (doc["components"] as Record<string, unknown> | undefined) ?? {};
  const schemas = (components["schemas"] as Record<string, unknown> | undefined) ?? {};
  schemas["ProblemDetails"] = PROBLEM_DETAILS_COMPONENT_SCHEMA;
  components["schemas"] = schemas;
  doc["components"] = components;

  const paths = doc["paths"] as Record<string, Record<string, Record<string, unknown>>> | undefined;
  if (!paths) {
    return doc;
  }

  for (const pathItem of Object.values(paths)) {
    for (const [method, operation] of Object.entries(pathItem)) {
      if (!["get", "post", "put", "patch", "delete"].includes(method.toLowerCase())) {
        continue;
      }
      const responses = (operation["responses"] as Record<string, Record<string, unknown>> | undefined) ?? {};

      for (const [status, responseObj] of Object.entries(responses)) {
        if (!isErrorStatusCode(status)) {
          continue;
        }
        responses[status] = {
          description:
            typeof responseObj["description"] === "string" &&
            responseObj["description"] !== "Default Response"
              ? responseObj["description"]
              : `RFC 9457 Problem Details (${status})`,
          content: {
            "application/problem+json": {
              schema: PROBLEM_DETAILS_REF,
            },
          },
        };
      }

      if (!responses["500"]) {
        responses["500"] = {
          description: "Internal Server Error (RFC 9457 Problem Details)",
          content: {
            "application/problem+json": {
              schema: PROBLEM_DETAILS_REF,
            },
          },
        };
      }

      operation["responses"] = responses;
    }
  }

  return doc;
}

export interface BuildAppOptions {
  env?: AppEnv | undefined;
  skipDb?: boolean | undefined;
  disableReaper?: boolean | undefined;
  loggerLevel?: string | undefined;
}

export async function buildApp(options: BuildAppOptions = {}): Promise<FastifyInstance> {
  const env = options.env ?? createOpenApiStubEnv();

  const fastify = Fastify({
    logger: buildLoggerOptions({
      level: options.loggerLevel ?? (env.NODE_ENV === "test" ? "silent" : "info"),
    }),
    trustProxy: env.TRUSTED_PROXY_CIDRS,
    requestIdHeader: "x-request-id",
    genReqId(req) {
      return resolveRequestId(req.headers["x-request-id"]);
    },
    keepAliveTimeout: 95_000,
    routerOptions: {
      ignoreTrailingSlash: false,
    },
  });

  // Node HTTP server timeouts strictly above Traefik v3 default 90s idleConnTimeout
  fastify.server.keepAliveTimeout = 95_000;
  fastify.server.headersTimeout = 96_000;

  fastify.setValidatorCompiler(validatorCompiler);
  fastify.setSerializerCompiler(serializerCompiler);

  fastify.addHook("onSend", async (request, reply, payload) => {
    reply.header("X-Request-Id", request.id);
    if (request.url.startsWith("/api/v1/")) {
      reply.header("Cache-Control", "no-store, private");
      reply.header("Vary", "Origin");
      reply.header("Access-Control-Expose-Headers", "X-Request-Id, Retry-After");
    }
    return payload;
  });

  await fastify.register(errorHandlerPlugin);

  await fastify.register(cors, {
    origin: env.CORS_ORIGIN,
    credentials: true,
    methods: ["GET", "POST", "PATCH", "OPTIONS"],
    allowedHeaders: ["Content-Type", "X-Request-Id"],
    exposedHeaders: ["X-Request-Id", "Retry-After"],
  });

  await fastify.register(cookie);

  await fastify.register(swagger, {
    openapi: {
      openapi: "3.1.0",
      info: {
        title: "ReferGo Control Plane API",
        description:
          "Operational control plane for the ReferGo WhatsApp B2B shipping platform with isolated Overlay Delta demo sandboxes.",
        version: "0.1.0",
      },
      servers: [
        {
          url: "https://refergo-ops-api.refer-pc.dev",
          description: "Production API",
        },
        {
          url: "http://localhost:3000",
          description: "Local development API",
        },
      ],
      components: {
        securitySchemes: {
          demoSessionCookie: {
            type: "apiKey",
            in: "cookie",
            name: "__Host-refergo_demo",
            description: "Signed HMAC-SHA256 demo sandbox session cookie (refergo_demo in local dev).",
          },
        },
      },
      security: [{ demoSessionCookie: [] }],
      tags: [
        { name: "Health", description: "Liveness and readiness probes" },
        { name: "Sandbox", description: "Isolated demo session lifecycle" },
        { name: "Overview", description: "Operational KPI summary" },
        { name: "Orders", description: "Synthetic shipping orders" },
        { name: "Escalations", description: "AI advisor escalation triage" },
        { name: "Sessions", description: "Human takeover locks" },
        { name: "Failed Deliveries", description: "Delivery and LLM error audit" },
        { name: "Agencies", description: "Shalom/Olva courier branches and sync audits" },
        { name: "Audit Log", description: "Caller-scoped mutation audit trail" },
        { name: "Payment Reviews", description: "Synthetic Yape/Plin receipt verification (P1)" },
      ],
    },
    transform: jsonSchemaTransform,
    transformObject(input) {
      const transformed = jsonSchemaTransformObject(input) as Record<string, unknown>;
      return normalizeOpenApiProblemResponses(transformed) as unknown as ReturnType<
        typeof jsonSchemaTransformObject
      >;
    },
  });

  await fastify.register(dbPlugin, {
    connectionString: env.DATABASE_URL,
    skipDb: options.skipDb,
  });
  await fastify.register(rateLimitPlugin, { env });
  await fastify.register(demoSessionPlugin, { env });

  fastify.get(
    "/openapi.json",
    {
      schema: {
        hide: true,
      },
    },
    async () => fastify.swagger(),
  );

  await fastify.register(healthRoutes);
  await fastify.register(sandboxRoutes);
  await fastify.register(overviewRoutes);
  await fastify.register(ordersRoutes);
  await fastify.register(escalationsRoutes);
  await fastify.register(sessionsRoutes);
  await fastify.register(failedDeliveriesRoutes);
  await fastify.register(agenciesRoutes);
  await fastify.register(auditLogRoutes);
  await fastify.register(paymentReviewsRoutes);

  return fastify;
}
