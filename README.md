# ReferGo Control Plane

[![CI & Deploy](https://github.com/ReferCry/refergo-control-plane/actions/workflows/ci-deploy.yml/badge.svg)](https://github.com/ReferCry/refergo-control-plane/actions/workflows/ci-deploy.yml)
![Node](https://img.shields.io/badge/node-%3E%3D22-339933)
![PostgreSQL](https://img.shields.io/badge/postgresql-17-4169E1)

> **Live Demo:** [https://refergo-ops.refer-pc.dev](https://refergo-ops.refer-pc.dev) — Zero-login isolated recruiter sandbox (`SYNTHETIC TEST FIXTURE — NO REAL PII`).
> **Language:** English | [Español (README.es.md)](./README.es.md)

## Overview

`ReferGo Control Plane` is a standalone full-stack operational backoffice for the ReferGo WhatsApp B2B shipping platform. Recruiters land directly in an isolated `45`-minute sandbox session (`demo_session_id`) backed by an Overlay Delta schema (`refergo_ops`) layered over an immutable PostgreSQL 17 baseline (`refergo_bot`), with zero access to production `n8n` networks or real customer data.

The repository also serves as the reusable TypeScript backend chassis (`Fastify v5` + `Zod` + `OpenAPI 3.1` + `Drizzle ORM` + `pino`) copied into subsequent portfolio projects with zero cross-repo npm runtime coupling.

## Domain Glossary

Peru-specific logistics and payments terms referenced throughout the UI, API, and fixtures:

*   **Yape:** Peruvian instant mobile wallet (BCP) used for QR and phone-number transfers in PEN.
*   **Plin:** Peruvian interoperable instant mobile wallet network linking major local banks in PEN.
*   **Shalom:** Peruvian domestic parcel and cargo courier operating a nationwide agency network.
*   **Olva:** Peruvian domestic courier and logistics operator (`Olva Courier`) with urban and provincial pickup points.
*   **DNI:** *Documento Nacional de Identidad* — Peru's 8-digit national identification number (synthetic `12345678` only in fixtures).

## Architecture

The static SPA runs on Cloudflare Workers Static Assets (`0 MB` VPS RAM). The API (`p1-api`) joins `dokploy-network` for Traefik ingress and internal `p1_net` for database access. `p1-postgres` attaches exclusively to `p1_net` with zero published host ports and no shared network or credentials with production `n8nwithpostgres`.

```mermaid
flowchart LR
    user["Recruiter Browser"] -->|"HTTPS"| ui["Cloudflare Workers Static Assets (refergo-ops.refer-pc.dev)"]
    user -->|"HTTPS Full (strict)"| cf["Cloudflare Proxy (refergo-ops-api.refer-pc.dev)"]

    subgraph dokploy_net ["dokploy-network (shared ingress)"]
        traefik["Dokploy Traefik v3 (ingress + CF Origin CA / AOP mTLS)"]
        api["p1-api: node:22-slim / Fastify v5 (Swarm 256M, heap 128M, pool max: 5)"]
    end

    subgraph p1_internal ["p1_net (internal only)"]
        db["p1-postgres: postgres:17-alpine (Swarm 384M)"]
    end

    subgraph n8n_internal ["Production n8n internal DB network (disconnected)"]
        n8n["n8nwithpostgres (isolated)"]
    end

    cf -->|"CF Origin CA + AOP mTLS"| traefik
    traefik --> api
    api -->|"p1_net"| db
    db -->|"host docker exec"| backup["Host cron: pg_dump -Fc (04:30 UTC, 14d)"]
    backup --> r2["Cloudflare R2 (dokploy-backups-refer)"]
```

## Key Features

*   **Zero-login Overlay Delta sandbox:** Signed `__Host-refergo_demo` cookie (`45m` TTL, `HMAC-SHA256`, `timingSafeEqual`, dual-key rotation) isolates concurrent visitors in `refergo_ops` while keeping `refergo_bot` read-only for `p1_app`.
*   **Human Takeover lock & AI escalation triage:** `OPEN -> HANDLED | DISMISSED` escalation workflow, `GREATEST()` preservation of longer `45m` locks, audited early release (`override_kind = 'RELEASE'`), and opaque `AES-256-GCM` `:sessionKey` route params.
*   **Courier agency explorer & delivery audits:** Parameterized SQL Haversine ranking (no PostGIS), accent-insensitive Spanish search, explicit `NULL`-coordinate / `needs_review` filters, `failed_deliveries` resolution, and `aborted_circuit_breaker` sync run inspection.
*   **Feature-flagged synthetic payment reviews (P1):** Unconditionally registered OpenAPI routes for watermarked `Yape`/`Plin` fixture receipt verification (`VERIFIED` / `REJECTED_FRAUD` with optimistic CAS `409 Conflict` protection), gated via `ENABLE_PAYMENT_REVIEWS`.
*   **Observability & hardening:** `X-Request-Id` correlation, **14** `pino` PII redaction paths + `req.url` scrubbing, RFC 9457 `application/problem+json` errors, exact `Origin` + `Content-Type: application/json` CSRF enforcement, per-IP/session/global rate caps, and bounded drain-loop session reaping.

## Local Quickstart (1-Command DB + API)

No production credentials or external API keys are required. Start PostgreSQL 17, load ReferGo's 5 ordered baseline SQL migrations, initialize least-privilege roles (`p1_app`, `p1_backup`), run Drizzle `refergo_ops` migrations, apply grants, and boot `p1-api` with a single command:

```bash
docker compose -f docker-compose.local.yml up --build
```

Verify the running API:

```bash
curl -s http://localhost:3000/healthz
curl -s http://localhost:3000/readyz
```

To run the React + Vite frontend locally against `p1-api` (in a second terminal):

```bash
pnpm install
VITE_API_BASE_URL=http://localhost:3000 pnpm --filter @refergo/web dev
```

Open `http://localhost:5173`. Stop and remove local containers with:

```bash
docker compose -f docker-compose.local.yml down -v
```

## Repository Layout

```text
refergo-control-plane/
  apps/
    api/        # Fastify v5 API, Drizzle refergo_ops migrations, Vitest suites
    web/        # React + Vite SPA, generated OpenAPI client, Playwright E2E
  deploy/       # Swarm stack, R2 nightly backup script, demo timestamp refresher
  docs/
    adr/        # Architecture Decision Records (0001, 0002)
    designs/    # Design document
    runbook.md  # Seeding, TLS/mTLS, rollback, secret rotation, restore drill
  scripts/      # PII denylist scanner
  sql/          # 5 ordered ReferGo baseline migrations, seeds, role/grant scripts
  openapi.yaml  # Committed OpenAPI 3.1 contract emitted from Zod schemas
```

## API & Contract Verification

All **18** routes (`17` API/health paths in `openapi.yaml` plus `GET /openapi.json` with `schema: { hide: true }`) derive from Zod schemas. Regenerate, lint with Redocly, and verify zero drift:

```bash
pnpm openapi:check
```

## Testing & Security

```bash
./scripts/check-pii-denylist.sh
pnpm -r typecheck
pnpm lint
pnpm --filter @refergo/api test:coverage
pnpm --filter @refergo/web test:e2e
```

*   `test:coverage` executes against PostgreSQL 17 using the least-privilege `p1_app` role and enforces `>= 85%` branch coverage on `src/modules`, `src/http`, and `src/observability`.
*   `test:e2e` runs Playwright across desktop (`1280x800`) and mobile (`390x844`) viewports against a live `p1-api` + PostgreSQL 17 + built SPA stack.

## Operations & Documentation

*   [Design Document](./docs/designs/refergo-control-plane.md)
*   [Operations Runbook](./docs/runbook.md) — Day-1 seeding, host cron jobs (`backup-p1-r2.sh`, `refresh-demo-timestamps.sh`), Cloudflare Origin CA / AOP mTLS, GHCR `:<git-sha>` rollbacks, secret rotation, and disposable `pg_restore` drill
*   [ADR 0001 — Fastify v5 Backend Chassis](./docs/adr/0001-fastify-v5-chassis.md)
*   [ADR 0002 — Overlay Delta Sandbox Isolation](./docs/adr/0002-overlay-delta-sandbox-isolation.md)
