# ADR 0001: Fastify v5 TypeScript Backend Chassis

*   **Status:** Accepted
*   **Date:** 2026-12-26
*   **Decision Makers:** Fernando Polo
*   **Related Design:** [ReferGo Control Plane Design](../designs/refergo-control-plane.md)

## Context

`ReferGo Control Plane` (`p1-api`) serves an operational backoffice over an isolated PostgreSQL 17 database (`p1-postgres`) within a tight Docker Swarm memory limit (`256M` container cap, `--max-old-space-size=128`). The same repository layout will also act as the standalone reference TypeScript backend template copied into Project 2 (a subsequent portfolio backend adding `PgBoss` delayed SLA jobs and `pdfkit` certificate streaming), with zero cross-repo npm runtime coupling.

Key requirements for the HTTP chassis:

1.  Single source of truth for validation and **OpenAPI 3.1** artifacts (`openapi.yaml` and live `GET /openapi.json`) feeding generated frontend types (`openapi-typescript`).
2.  Structured JSON logging with `X-Request-Id` correlation and **14** PII redaction paths plus custom `req.url` scrubbing.
3.  Deterministic `SIGTERM`/`SIGINT` graceful shutdown clearing background timers and closing the `pg.Pool` exactly once inside Swarm's `stop_grace_period: 15s`.
4.  Direct Node stream ergonomics reusable for future `pdfkit` responses in Project 2.
5.  Familiar, minimal-boilerplate server plugin architecture enforcing encapsulation discipline (`fastify-plugin`).

## Decision

Adopt **Fastify v5** paired with pinned compatible minors of:

*   `fastify-type-provider-zod` + `zod` for runtime request/response validation and Zod-to-JSON-Schema transforms.
*   `@fastify/swagger` to emit both committed `openapi.yaml` and live `GET /openapi.json` (`schema: { hide: true }` so the specification stays non-recursive).
*   `@fastify/cookie`, `@fastify/cors`, and `@fastify/rate-limit` for session cookies, exact-origin CORS, and per-session mutation throttling.
*   Built-in `pino` logging with explicit redaction paths and serializers.
*   `pg` + `drizzle-orm` (migrations scoped exclusively to `refergo_ops`).

All shared infrastructure plugins (`db`, `demoSession`, `errorHandler`, `rateLimit`, `cors`) MUST be wrapped with `fastify-plugin` (`fp(...)`) so Fastify scope encapsulation never hides decorators or hooks from domain route modules.

## Alternatives Considered

### Hono (`@hono/node-server` + `@hono/zod-openapi`)

*   **Pros:** Web Standard `Request`/`Response` portability (including Cloudflare Workers) and potentially lower idle memory footprint (unmeasured estimate: ~15–25 MB less idle RAM than Fastify).
*   **Cons:** Requires manual wiring for `pino` structured logging and Swarm shutdown hooks, has a smaller Node server plugin ecosystem, and requires bridging Node `PassThrough` streams to Web `ReadableStream` for Project 2's `pdfkit` certificate generation.
*   **Reason for Rejection:** Fastify v5 integrates `pino`, lifecycle hooks (`onClose`), OpenAPI 3.1 generation, and native Node streams out of the box.

### .NET 8/9

*   **Pros:** Broad adoption in enterprise hiring stacks in Peru.
*   **Cons:** Introduces a second language and ORM across a compact multi-project schedule, preventing backend chassis reuse between Projects 1 and 2.
*   **Reason for Rejection:** Standardizing Projects 1 and 2 on TypeScript preserves template reuse and velocity.

## Consequences

*   **Positive:**
    *   Committed `openapi.yaml`, live `/openapi.json`, and `apps/web/src/api/schema.d.ts` stay strictly synchronized via `pnpm openapi:check` and `@redocly/cli lint`.
    *   Built-in `pino` redaction and `X-Request-Id` correlation keep PII out of container logs by construction.
    *   Native Node streams and `onClose` hooks carry forward cleanly to Project 2.
*   **Negative / Trade-offs:**
    *   Slightly higher runtime overhead than minimal Web-standard routers; mitigated by `--max-old-space-size=128`, `MALLOC_ARENA_MAX=2`, and `pg.Pool` `max: 5`.
    *   `fastify-type-provider-zod`, `zod`, and `@fastify/swagger` minors must stay pinned together (using `~` tilde ranges) to avoid schema-transform drift.
    *   Every shared plugin requires explicit `fp(...)` wrapping, which must be enforced during review and integration tests.
    *   `keepAliveTimeout` (`95000ms`) and `headersTimeout` (`96000ms`) must remain strictly above Traefik v3's default `90s` `idleConnTimeout`.
