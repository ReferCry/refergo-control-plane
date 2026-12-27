# ADR 0002: Overlay Delta Sandbox Isolation Pattern

*   **Status:** Accepted
*   **Date:** 2026-12-26
*   **Decision Makers:** Fernando Polo
*   **Related Design:** [ReferGo Control Plane Design](../designs/refergo-control-plane.md)

## Context

`ReferGo Control Plane` is a zero-login public recruiter demo backed by an isolated standalone PostgreSQL 17 instance (`p1-postgres`, `384M` Swarm memory limit). It loads ReferGo's **5** ordered baseline SQL migrations into `refergo_bot` (plus `public.refergo_bot_ai_chat_histories`), courier agency seeds (`seed-agencies-shalom-olva.sql`), and synthetic operational fixtures (`demo-baseline.sql`).

Recruiters visiting the live demo concurrently must be able to:

1.  Extend or release **30-minute Human Takeover locks** on `bot_sessions` (preserving a longer pre-existing `45m` lock via `GREATEST()`, and masking it cleanly after `RELEASE`).
2.  Triage `ai_escalations` (`OPEN -> HANDLED | DISMISSED`).
3.  Resolve `failed_deliveries`.
4.  Inspect and reset their workspace without affecting any other visitor or mutating baseline rows.
5.  Optionally verify or reject synthetic `Yape`/`Plin` payment receipts (`refergo_ops.payment_reviews`, gated by `ENABLE_PAYMENT_REVIEWS`).

## Decision

Implement an **Overlay Delta Pattern** inside a separate Drizzle-managed `refergo_ops` schema while keeping `refergo_bot` completely immutable to the application runtime:

*   **Read-only baseline (`refergo_bot`):** Populated strictly by ordered raw SQL migrations (`00-load-refergo-baseline.sh`). Drizzle `drizzle.config.ts` sets `schemaFilter: ["refergo_ops"]` so ORM migrations never touch `refergo_bot` or `public`. At runtime, the `p1_app` PostgreSQL role holds only `USAGE, SELECT` on `refergo_bot`, and `public.refergo_bot_ai_chat_histories` is explicitly revoked (`REVOKE ALL`).
*   **Ephemeral session ownership (`refergo_ops.demo_sessions`):** Every visitor receives a signed, host-only, `HttpOnly`, `Secure`, `SameSite=Lax`, `Path=/` cookie (`__Host-refergo_demo`, `45`-minute TTL, verified with `HMAC-SHA256` and `crypto.timingSafeEqual`). Child override tables carry `FOREIGN KEY (demo_session_id) REFERENCES refergo_ops.demo_sessions(id) ON DELETE CASCADE`.
*   **Sparse per-visitor override tables:**
    *   `session_takeover_overrides` (`override_kind` in `'EXTEND' | 'RELEASE'` with paired `CHECK` constraints). Effective lock expression: `CASE WHEN override_kind = 'RELEASE' THEN NULL ELSE COALESCE(override.human_takeover_until, base.human_takeover_until) END`.
    *   `escalation_triage_overrides` (overlays `ai_escalations.status`).
    *   `delivery_resolution_overrides` (overlays `failed_deliveries.resolved`).
    *   `payment_reviews` (synthetic queue with optimistic `version` CAS protection; schema created Day 1, runtime gated via `ENABLE_PAYMENT_REVIEWS`).
    *   `audit_log` (append-only to API handlers, bounded to `500` rows per session).
    *   `ip_session_limits` (atomic per-IP hourly creation counter).
*   **Bounded lifecycle & abuse controls:**
    *   Per-IP cap: `IP_SESSIONS_PER_HOUR = 20` (keyed on `HMAC-SHA256` with normalized IPv4-mapped IPv6 and IPv6 `/64` prefix masking).
    *   Global active cap: `<= 2,000` active sessions serialized via `pg_advisory_xact_lock(71001)`.
    *   Per-session delta cap: `MAX_DELTAS_PER_SESSION = 200` on new `INSERT`s only (never blocking `UPDATE`s such as `release`, or `DELETE`s such as `reset`; excludes the 4 seeded P1 `payment_reviews` rows).
    *   Background reaper: executes under `pg_try_advisory_lock(71002)` at startup and every `15` minutes in a bounded drain loop (`LIMIT 100 ... FOR UPDATE SKIP LOCKED`, up to `30` iterations per table per tick).
*   **Host timestamp maintenance:** `deploy/refresh-demo-timestamps.sh` refreshes only the single synthetic `45m`-locked `bot_sessions` row and synthetic `rate_limits.bucket_date` every 30 minutes via `docker exec` as the DB owner role, keeping CUJ 2 live without loosening `p1_app` read-only grants.

## Alternatives Considered

### Per-Session PostgreSQL Schemas or Baseline Row Cloning

*   **Pros:** Hard table-level isolation per visitor without `LEFT JOIN` overlay queries.
*   **Cons:** Multiplies storage, migration complexity, sequence burn on resets, and session-creation latency inside the `384M` PostgreSQL memory cap (especially if agency counts grow from 14 to ~1,000+ post-sync).
*   **Reason for Rejection:** Sparse overlay rows use negligible storage and make session reset and expiry reaping a single cascading `DELETE`.

### Direct Mutations on `refergo_bot`

*   **Pros:** Simpler read queries with no joins.
*   **Cons:** Concurrent visitors overwrite each other's triage state and takeover locks, breaking sandbox isolation and requiring destructive reseeds.
*   **Reason for Rejection:** Violates concurrent recruiter isolation (CUJ 1) and blurs authoritative schema ownership.

## Consequences

*   **Positive:**
    *   Zero cross-visitor contamination; every visitor starts from identical baseline state.
    *   `p1_app` cannot accidentally mutate or delete `refergo_bot` baseline records or read `public.refergo_bot_ai_chat_histories`.
    *   `refergo_bot` remains 100% faithful to ReferGo's production ordered SQL migrations.
    *   Resetting or expiring a session cleans up all visitor state atomically via `ON DELETE CASCADE`.
*   **Negative / Trade-offs:**
    *   Read queries must compute effective state using `LEFT JOIN` overlay expressions (notably `override_kind = 'RELEASE'` masking baseline locks).
    *   Baseline schema parity must be maintained via raw SQL scripts rather than Drizzle DDL.
    *   A lightweight host cron (`refresh-demo-timestamps.sh`) is required to keep the synthetic `45m` lock and `America/Lima` `rate_limits.bucket_date` current.
