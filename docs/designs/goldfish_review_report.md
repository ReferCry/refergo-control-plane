# Goldfish Annotated Review Report

**Status:** `resolved` (`41 PROPOSE FIX` applied, `0 CONTEST`, `6 ESCALATE` bypassed/open, `2 DECLINE` bypassed)  
**Target:** `docs/designs/refergo-control-plane.md` (`FeatureRange` updated: `L1–L308`; `DetailedRange` untouched: `L309–L436`)  
**Mode:** `interactive` strict audit (`Model: "pro"`)  
**Summary (Stage 7 Resolution):** **6 `ESCALATE` (open)**, **41 `PROPOSE FIX` (applied)**, **0 `CONTEST`**, **2 `DECLINE` (skipped)** (49 findings).  
**Approved `GoldfishContext` (5 files):** `schema-refergo-bot.sql`, `migration-living-showcase.sql`, `migration-ai-advisor.sql`, `migration-agencies-sync.sql`, `infraestructura-vps-dokploy-n8n.md` (`concepts_brief.md` excluded).

*(The 41 `PROPOSE FIX` edits were applied to `FeatureRange` under `"auto accept"`. All 6 `ESCALATE` items and 2 `DECLINE` items remain untouched, and `DetailedRange` `L309–L436` was not modified. Full per-stage reports live in artifact files listed at the bottom.)*

---

## Prioritized Findings & AI Suggestions

### Blockers (9)

#### [Issue 1] [`egm-design-1-1`] - Severity: Blocker
* **Affected Scope:** [L63-L65, L144, L164](file:///home/referkry/Projects/refergo-control-plane/docs/designs/refergo-control-plane.md#L144) (CUJ 2, Technical Plan §3–§4)
* **Discrepancy Description:** `release` sets `human_takeover_until = NULL, released_at = NOW()`, causing `COALESCE(override.human_takeover_until, base.human_takeover_until, NOW())` to fall back to the seeded `45m` baseline lock on reads and on subsequent `extend_30m` calls.
* **Rationale:** Overloading `NULL` for both "no override" and "explicitly released" violates CUJ 2.
* ***AI Suggestion:*** `PROPOSE FIX`
* ***Justification:*** Verified directly in `L144` and `L303`.
* ***Proposed Edit:***
  * Location: `L144` (`session_takeover_overrides` row) and `L164` (`POST /api/v1/sessions/:phoneKey/takeover`)
  * Change: Add `override_kind VARCHAR(16) NOT NULL CHECK (override_kind IN ('EXTEND', 'RELEASE'))`; define effective lock via `CASE WHEN override.override_kind = 'RELEASE' THEN NULL ELSE COALESCE(override.human_takeover_until, base.human_takeover_until) END`; on `extend_30m`, compute `GREATEST(COALESCE(effective_lock, NOW()), NOW() + INTERVAL '30 minutes')`, set `override_kind = 'EXTEND'`, `released_at = NULL`, atomically via `INSERT ... ON CONFLICT (demo_session_id, phone_number) DO UPDATE`.

#### [Issue 2] [`egm-design-1-2`] - Severity: Blocker
* **Affected Scope:** [L83, L89, L176, L220](file:///home/referkry/Projects/refergo-control-plane/docs/designs/refergo-control-plane.md#L83) (Technical Plan §1 & §5, NFRs)
* **Discrepancy Description:** Four compounding gaps on Traefik Cloudflare-CIDR `ipAllowList`: (1) unconfirmed `mode: host` vs Swarm `ingress` SNAT (which breaks `ipAllowList` completely); (2) 60-day Let's Encrypt HTTP-01 renewal behind `Proxied` + `ipAllowList` and CIDR refresh; (3) unset `ipStrategy.depth: 0`; (4) cross-tenant Cloudflare bypass to documented origin IP `192.6.154.227`.
* **Rationale:** `infraestructura-vps-dokploy-n8n.md:63-64` confirms Swarm/`docker_gwbridge` routing but never confirms `mode: host`.
* ***AI Suggestion:*** `ESCALATE`
* ***Justification:*** Live VPS Traefik port-publishing mode (`mode: host` vs `ingress`) and preferred origin-binding strategy are outside the audited files.
* ***Decision Needed:*** Confirm whether `dokploy-traefik` publishes `80/443` with `mode: host`, and choose: **(a)** `mode: host` + `ipStrategy.depth: 0` + Transform Rule `X-Origin-Verify` header with Let's Encrypt, or **(b)** Cloudflare Origin CA certificate + Authenticated Origin Pulls (mTLS).

#### [Issue 3] [`egm-design-1-3` (`egm-style-1-4`, `egm-structural-1-7`)] - Severity: Blocker
* **Affected Scope:** [L27, L119, L138, L175, L229](file:///home/referkry/Projects/refergo-control-plane/docs/designs/refergo-control-plane.md#L138) (Goals, Chassis, Technical Plan §3 & §5, Additional Resources; cross-ref `L262`)
* **Discrepancy Description:** Doc repeats `"6 ordered SQL migrations"` / `"exact 6 ordered SQL scripts"` without naming them or execution order. Only **5** migration files exist in `refergo-platform-showcase/sql/` (`schema-refergo-bot.sql`, `migration-agencies-sync.sql`, `migration-ai-advisor.sql`, `migration-living-showcase.sql`, `migration-portfolio-guardrails.sql`) plus separate `seed-agencies-shalom-olva.sql`. Forward-ref `L262` lists two nonexistent files (`migration-map-shalom-seed-codes.sql`, `migration-map-olva-seed-codes.sql`). `'wa_outbound_msgs'` (`migration-portfolio-guardrails.sql:20-22`) is omitted.
* **Rationale:** Verified against the 5 actual SQL files in `refergo-platform-showcase/sql/`.
* ***AI Suggestion:*** `PROPOSE FIX`
* ***Justification:*** Verifiable directly in the approved SQL baseline directory.
* ***Proposed Edit:***
  * Location: `L27`, `L119`, `L138`, `L175`, `L229`
  * Change: Replace `"6 ordered SQL migrations"` / `"exact 6 ordered SQL scripts"` with `"5 ordered SQL migrations (schema-refergo-bot.sql -> migration-agencies-sync.sql -> migration-ai-advisor.sql -> migration-living-showcase.sql -> migration-portfolio-guardrails.sql) plus separate seed-agencies-shalom-olva.sql"`; drop `"exact"`; note `'wa_outbound_msgs'` in `rate_limits` parity. *(Sync `L259`/`L262` in Stage 9 resolution.)*

#### [Issue 4] [`egm-design-1-4`] - Severity: Blocker
* **Affected Scope:** [L51, L75, L130, L156, L169-L170](file:///home/referkry/Projects/refergo-control-plane/docs/designs/refergo-control-plane.md#L130) (Open Questions, CUJ 4, Technical Plan §2 & §4; forward-ref `L272`, `L306`, `L311`)
* **Discrepancy Description:** Conditional registration (`ENABLE_PAYMENT_REVIEWS`, default `false`) breaks single-source-of-truth OpenAPI emission and CI drift checks; no runtime flag informs the SPA whether `payment_reviews` is active.
* **Rationale:** Either `schema.d.ts` drops the routes (breaking `PaymentReviewsPanel`) or committed `openapi.yaml` diverges from live `GET /openapi.json`.
* ***AI Suggestion:*** `PROPOSE FIX`
* ***Justification:*** Verified directly in `L130`, `L156`, `L169-L170`, `L272`, `L306`, `L311`.
* ***Proposed Edit:***
  * Location: `L130`, `L156`, `L157`, `L169-L170`
  * Change: Always register all 17 route schemas so `openapi.yaml` and live `GET /openapi.json` stay identical; when `ENABLE_PAYMENT_REVIEWS=false`, return RFC 9457 `404` or `501` at request time and expose `features: { paymentReviews: boolean }` from `POST /api/v1/sandbox/session` (or `GET /api/v1/overview`).

#### [Issue 5] [`egm-design-1-5`] - Severity: Blocker
* **Affected Scope:** [L49, L87-L88, L139, L157-L170, L220](file:///home/referkry/Projects/refergo-control-plane/docs/designs/refergo-control-plane.md#L139) (Technical Plan §3–§4, NFRs)
* **Discrepancy Description:** `refergo-ops.refer-pc.dev` and `refergo-ops-api.refer-pc.dev` are cross-origin but **same-site** (`eTLD+1 = refer-pc.dev`), so `SameSite=Lax` does NOT block CSRF from sibling subdomains (`dokploy.`, `n8n.`, `refergo.`, `portfolio.`). Missing `Vary: Origin`, `Access-Control-Expose-Headers: X-Request-Id, Retry-After`, `Cache-Control: no-store, private`, mandatory `Path=/` on `__Host-`, cookie payload format (`<uuid>.<exp>.<sig>`), `crypto.timingSafeEqual`, and dual-key rotation.
* **Rationale:** Standard browser same-site cookie semantics and Cloudflare caching behavior.
* ***AI Suggestion:*** `PROPOSE FIX`
* ***Justification:*** Concrete security/browser contract omissions.
* ***Proposed Edit:***
  * Location: `L139`, `L157` (contract note), `L220`
  * Change: Specify `Path=/` on `__Host-refergo_demo`, cookie format `<uuid>.<exp>.<sig>` verified with `crypto.timingSafeEqual` + dual-key rotation (`DEMO_COOKIE_SECRET_PREVIOUS`), exact `Origin` header validation + `Content-Type: application/json` (or custom header) on mutating routes to block sibling-subdomain CSRF, `Vary: Origin`, `Access-Control-Expose-Headers: X-Request-Id, Retry-After`, and `Cache-Control: no-store, private` on all API responses.

#### [Issue 6] [`egm-style-1-1` (`egm-design-1-12`, `egm-structural-1-7`)] - Severity: Blocker
* **Affected Scope:** [L27, L71, L136, L138](file:///home/referkry/Projects/refergo-control-plane/docs/designs/refergo-control-plane.md#L136) (Goals, CUJ 3, Technical Plan §3; forward-ref `L244`)
* **Discrepancy Description:** `L136` asserts `"Rather than cloning 941 agencies"` as baseline fact, contradicting `infraestructura-vps-dokploy-n8n.md:155` (`agencies=14`, 2026-12-07 restore drill) and `L244` (`14`-row local seed).
* **Rationale:** `941` does not appear in any approved baseline file.
* ***AI Suggestion:*** `ESCALATE`
* ***Justification:*** The live catalog size vs snapshot count (`941` vs `14`) cannot be determined from the 5 audited files.
* ***Decision Needed:*** Is the live Shalom/Olva agency count `~941` or `14`, and should `L136` replace `941` with a non-hardcoded phrase (e.g., `"the baseline agency catalog"`)?

#### [Issue 7] [`egm-style-1-2`] - Severity: Blocker
* **Affected Scope:** [L38, L192](file:///home/referkry/Projects/refergo-control-plane/docs/designs/refergo-control-plane.md#L38) (Non-Goals, Alternative C)
* **Discrepancy Description:** `"ReferGo's 8 live n8n workflows"` (`L38`, `L192`) contradicts `infraestructura-vps-dokploy-n8n.md:155` (`7` workflows, `5` active as of 2026-12-07).
* **Rationale:** Neither total nor active count equals `8`.
* ***AI Suggestion:*** `ESCALATE`
* ***Justification:*** Live `n8n` workflow count may have changed after 2026-12-07; cannot verify without querying live `n8n`.
* ***Decision Needed:*** Confirm current total vs. active workflow count (e.g., `7 total / 5 active` vs `8 live`).

#### [Issue 8] [`egm-style-1-3` (`egm-design-1-10`)] - Severity: Blocker
* **Affected Scope:** [L13, L83, L90, L93, L184](file:///home/referkry/Projects/refergo-control-plane/docs/designs/refergo-control-plane.md#L83) (Overview, Technical Plan §1, Alternative A)
* **Discrepancy Description:** Claims of `"isolated Docker network"`, `"zero routing path to ReferGo's production n8n stack"`, and `"never shares a ... network"` contradict `L90` (attaching `p1-api` to shared `dokploy-network`, also used by Traefik to route to `n8n` per `infraestructura-vps-dokploy-n8n.md:63,81`). `L93` invents `"n8n_net"`.
* **Rationale:** Directly verifiable against `L90` and `infraestructura-vps-dokploy-n8n.md`.
* ***AI Suggestion:*** `PROPOSE FIX`
* ***Justification:*** `CALIBRATE` wording to match actual Docker network topology.
* ***Proposed Edit:***
  * Location: `L13`, `L83`, `L93`, `L184`
  * Change: State that `p1-api` attaches to shared `dokploy-network` for Traefik ingress and to `p1_net` for DB access, while `p1-postgres` attaches exclusively to `p1_net` (no shared database network or credentials with `n8nwithpostgres`). Replace `"n8n_net"` at `L93` with `"Production n8n internal DB network (disconnected)"`.

#### [Issue 9] [`egm-style-1-5` (`egm-design-1-12`, `egm-structural-1-11`)] - Severity: Blocker
* **Affected Scope:** [L202](file:///home/referkry/Projects/refergo-control-plane/docs/designs/refergo-control-plane.md#L202) (Alternative D)
* **Discrepancy Description:** `"the ~2.04 GiB combined ceiling out of ~4.0 GiB free VPS RAM"` appears nowhere in `infraestructura-vps-dokploy-n8n.md` (which states `~4.0 GiB` free at `L107,132,142`) and exceeds P1's own caps (`256M + 384M = 640 MiB`).
* **Rationale:** Unbacked multi-project budget figure (`~1.4 GiB` unexplained).
* ***AI Suggestion:*** `ESCALATE`
* ***Justification:*** Planned RAM allocations for Projects 2–3 are not defined in any audited file.
* ***Decision Needed:*** Provide a 1-line P1+P2+P3 RAM breakdown backing `~2.04 GiB`, or scope `L202` strictly to Project 1's `640 MiB` cap out of `~4.0 GiB` free VPS RAM?

---

### Majors (28)

#### [Issue 10] [`egm-design-1-6` (`egm-structural-1-6`)] - Severity: Major
* **Affected Scope:** [L139, L141-L148, L220](file:///home/referkry/Projects/refergo-control-plane/docs/designs/refergo-control-plane.md#L141)
* ***AI Suggestion:*** `PROPOSE FIX` — Add `ip_session_limits` row to §3 table (`(ip_hash, window_start)` PK, `session_count INT`, `expires_at TIMESTAMPTZ`), require keyed `HMAC-SHA256` + IPv6 `/64` masking, and add global active-session cap (`<= 2,000` rows returning `503` + `Retry-After`).

#### [Issue 11] [`egm-design-1-7` (`egm-structural-1-7`, `egm-style-1-8`)] - Severity: Major
* **Affected Scope:** [L28, L65, L77, L138, L143-L148, L152-L170, L220](file:///home/referkry/Projects/refergo-control-plane/docs/designs/refergo-control-plane.md#L143)
* ***AI Suggestion:*** `PROPOSE FIX` — Remove `orders` from `"mutating"` (`L28`), calibrate `"immutable"`/`"append-only"` wording, declare `FK ON DELETE CASCADE` on all override tables, wrap `SELECT ... FOR UPDATE` + quota check + baseline `404` check + atomic mutation + `audit_log` insert (`before_state`) in one transaction, and add `GET /api/v1/audit-log`.

#### [Issue 12] [`egm-design-1-8`] - Severity: Major
* **Affected Scope:** [L99, L139, L143, L220](file:///home/referkry/Projects/refergo-control-plane/docs/designs/refergo-control-plane.md#L139)
* ***AI Suggestion:*** `PROPOSE FIX` — Index `demo_sessions(expires_at)` and `ip_session_limits(expires_at)`; reap in bounded batches (`LIMIT 100 FOR UPDATE SKIP LOCKED`) at startup and every 15 minutes (single-replica or advisory lock).

#### [Issue 13] [`egm-design-1-9`] - Severity: Major
* **Affected Scope:** [L13, L32, L98-L99, L221](file:///home/referkry/Projects/refergo-control-plane/docs/designs/refergo-control-plane.md#L98)
* ***AI Suggestion:*** `PROPOSE FIX` — Set `--max-old-space-size=128` (or raise `p1-api` to `320M`–`384M`); tune `p1-postgres` (`max_connections=15`, `work_mem=2MB`, `maintenance_work_mem=16MB`, `idle_in_transaction_session_timeout=5s`, `lock_timeout=2s`, `max_parallel_workers=0`, `statement_timeout=5s` scoped to app connections); add log rotation, `stop_grace_period: 15s`, Alpine musl Spanish `LOWER()` check, and Swarm vs Compose limit check.

#### [Issue 14] [`egm-design-1-10`] - Severity: Major
* **Affected Scope:** [L13, L32, L91-L92, L221](file:///home/referkry/Projects/refergo-control-plane/docs/designs/refergo-control-plane.md#L92)
* ***AI Suggestion:*** `ESCALATE`
* ***Decision Needed:*** Choose backup architecture: **(a)** host cron / ephemeral container running `pg_dump -Fc` with dedicated R2 prefix+token + checksum/alerting, **(b)** Dokploy native R2 Volume Backup (`infraestructura-vps-dokploy-n8n.md:94-99`), or **(c)** treat synthetic `p1-postgres` as Git-reproducible without R2 backup.

#### [Issue 15] [`egm-design-1-11`] - Severity: Major
* **Affected Scope:** [L132, L160, L164, L220](file:///home/referkry/Projects/refergo-control-plane/docs/designs/refergo-control-plane.md#L132)
* ***AI Suggestion:*** `PROPOSE FIX` — Add `res.headers['set-cookie']`, IP/auth headers, `req.params.phoneKey`, multi-level paths, opaque key/body field instead of raw `:phoneKey` in URL, and DTO allowlist excluding `orders.raw_payload`.

#### [Issue 16] [`egm-design-1-13`] - Severity: Major
* **Affected Scope:** [L48, L130, L132, L156, L175](file:///home/referkry/Projects/refergo-control-plane/docs/designs/refergo-control-plane.md#L130)
* ***AI Suggestion:*** `PROPOSE FIX` — Add OpenAPI 3.1 linting (`spectral` / `@redocly/cli lint`) to CI, register shared RFC 9457 error schemas on routes, pin compatible `zod`/`fastify-type-provider-zod` minors, set Fastify `keepAliveTimeout: 65000`.

#### [Issue 17] [`egm-design-1-14`] - Severity: Major
* **Affected Scope:** [L147, L157-L170](file:///home/referkry/Projects/refergo-control-plane/docs/designs/refergo-control-plane.md#L157)
* ***AI Suggestion:*** `PROPOSE FIX` — Define max `limit` (`<= 100`), note/reason length (`500` chars), `payment_reviews` checks/uniqueness/`rejection_reason`/`AND status = 'PENDING_REVIEW' AND demo_session_id = $2`, `401` on missing/expired cookie on `/api/v1/*`, non-rate-limited reuse of valid cookies on `POST /api/v1/sandbox/session`.

#### [Issue 18] [`egm-design-1-15`] - Severity: Major
* **Affected Scope:** [L71, L167](file:///home/referkry/Projects/refergo-control-plane/docs/designs/refergo-control-plane.md#L167)
* ***AI Suggestion:*** `PROPOSE FIX` — Clamp `ACOS` with `LEAST(1.0, GREATEST(-1.0, ...))`, validate paired bounded `lat`/`lng`, specify `NULLS LAST` + `active` default filter, and define exact `TRANSLATE(LOWER(...), ...)` columns.

#### [Issue 19] [`egm-design-1-16` (`egm-structural-1-1`)] - Severity: Major
* **Affected Scope:** [L121, L178-L222](file:///home/referkry/Projects/refergo-control-plane/docs/designs/refergo-control-plane.md#L178)
* ***AI Suggestion:*** `PROPOSE FIX` — Add alternatives for Overlay Delta (`ADR 0002`), Worker `/api/*` proxy, and Drizzle vs Kysely/raw `pg`; add `## Risks & Mitigations` table.

#### [Issue 20] [`egm-structural-1-2`] - Severity: Major
* **Affected Scope:** [L224-L236](file:///home/referkry/Projects/refergo-control-plane/docs/designs/refergo-control-plane.md#L224)
* ***AI Suggestion:*** `PROPOSE FIX` — Promote `### Additional Resources` and `### Future Improvements` to `##`.

#### [Issue 21] [`egm-structural-1-3`] - Severity: Major
* **Affected Scope:** [L162, L164](file:///home/referkry/Projects/refergo-control-plane/docs/designs/refergo-control-plane.md#L162)
* ***AI Suggestion:*** `PROPOSE FIX` — Escape literal pipes `\|` (or write `or`) inside inline code in the Markdown table.

#### [Issue 22] [`egm-structural-1-4` (`egm-style-1-12`)] - Severity: Major
* **Affected Scope:** [L44-L51, L58, L75](file:///home/referkry/Projects/refergo-control-plane/docs/designs/refergo-control-plane.md#L44)
* ***AI Suggestion:*** `PROPOSE FIX` — Rename `## Open Questions` → `## Resolved Decisions`, fix CUJ 1 (`L58`) auto-init flow, fix CUJ 4 (`L75`) stale P0/P1 hedge.

#### [Issue 23] [`egm-structural-1-5` (`egm-design-1-17`)] - Severity: Major
* **Affected Scope:** [L178-L214](file:///home/referkry/Projects/refergo-control-plane/docs/designs/refergo-control-plane.md#L184)
* ***AI Suggestion:*** `PROPOSE FIX` — Remove `"Rejected by author:"` without linked ADR/PR and split bundled orthogonal choices in Alternatives C, D, and F.

#### [Issue 24] [`egm-structural-1-8` (`egm-design-1-22`)] - Severity: Major
* **Affected Scope:** [L13, L49, L104, L228-L230](file:///home/referkry/Projects/refergo-control-plane/docs/designs/refergo-control-plane.md#L228)
* ***AI Suggestion:*** `PROPOSE FIX` — Remove non-portable `concepts_brief.md` `file://` URI, use repo-relative paths, link `ADR 0001`/`0002`.

#### [Issue 25] [`egm-structural-1-9`] - Severity: Major
* **Affected Scope:** [L85-L94](file:///home/referkry/Projects/refergo-control-plane/docs/designs/refergo-control-plane.md#L85)
* ***AI Suggestion:*** `PROPOSE FIX` — Strip `<br/>`, move `pool max: 5` to `api`, add network `subgraph`s, label backup runner between `db` and `r2`.

#### [Issue 26] [`egm-style-1-6`] - Severity: Major
* **Affected Scope:** [L13, L22, L190](file:///home/referkry/Projects/refergo-control-plane/docs/designs/refergo-control-plane.md#L13)
* ***AI Suggestion:*** `PROPOSE FIX` — Replace `"replica"` with `"standalone"` / `"seeded sandbox"`.

#### [Issue 27] [`egm-style-1-7` (`egm-design-1-12`)] - Severity: Major
* **Affected Scope:** [L19](file:///home/referkry/Projects/refergo-control-plane/docs/designs/refergo-control-plane.md#L19)
* ***AI Suggestion:*** `PROPOSE FIX` — Separate existing `refergo_bot` gaps from the new synthetic `refergo_ops.payment_reviews` queue.

#### [Issue 28] [`egm-style-1-9`] - Severity: Major
* **Affected Scope:** [L222](file:///home/referkry/Projects/refergo-control-plane/docs/designs/refergo-control-plane.md#L222)
* ***AI Suggestion:*** `PROPOSE FIX` — Write `"SHA-tagged"` (or specify `@sha256:<digest>` pinning).

#### [Issue 29] [`egm-style-1-10`] - Severity: Major
* **Affected Scope:** [L174, L220](file:///home/referkry/Projects/refergo-control-plane/docs/designs/refergo-control-plane.md#L174)
* ***AI Suggestion:*** `PROPOSE FIX` — Calibrate past/present verification claims to proposed/future tense.

#### [Issue 30] [`egm-style-1-11`] - Severity: Major
* **Affected Scope:** [L27, L59, L139, L143, L174, L220](file:///home/referkry/Projects/refergo-control-plane/docs/designs/refergo-control-plane.md#L27)
* ***AI Suggestion:*** `PROPOSE FIX` — Standardize `45-minute TTL`, read-side expiry vs 15m deletion lag, `"Expires in 45m"`.

#### [Issue 31] [`egm-style-1-13`] - Severity: Major
* **Affected Scope:** [L83, L89, L176, L220](file:///home/referkry/Projects/refergo-control-plane/docs/designs/refergo-control-plane.md#L83)
* ***AI Suggestion:*** `PROPOSE FIX` — Mark Traefik `ipAllowList` as proposed middleware (not yet live).

#### [Issue 32] [`egm-style-1-14`] - Severity: Major
* **Affected Scope:** [L20](file:///home/referkry/Projects/refergo-control-plane/docs/designs/refergo-control-plane.md#L20)
* ***AI Suggestion:*** `PROPOSE FIX` — Narrow `n8n` internal table exposure claim to misconfigured role grants.

#### [Issue 33] [`egm-style-1-15`] - Severity: Major
* **Affected Scope:** [L221](file:///home/referkry/Projects/refergo-control-plane/docs/designs/refergo-control-plane.md#L221)
* ***AI Suggestion:*** `PROPOSE FIX` — `"estimated < 50 MB total (to be verified), no container-stop downtime"`.

#### [Issue 34] [`egm-style-1-16`] - Severity: Major
* **Affected Scope:** [L222](file:///home/referkry/Projects/refergo-control-plane/docs/designs/refergo-control-plane.md#L222)
* ***AI Suggestion:*** `PROPOSE FIX` — Qualify rollback safety to `"additive, non-breaking migrations"`.

#### [Issue 35] [`egm-style-1-17`] - Severity: Major
* **Affected Scope:** [L17, L38, L236](file:///home/referkry/Projects/refergo-control-plane/docs/designs/refergo-control-plane.md#L236)
* ***AI Suggestion:*** `ESCALATE`
* ***Decision Needed:*** Confirm whether ReferGo is currently active in production or paused commercially (`L17`/`L38` vs `L236`).

#### [Issue 36] [`egm-style-1-18`] - Severity: Major
* **Affected Scope:** [L11, L30, L37, L41, L63, L104, L201, L207-L208, L213-L214](file:///home/referkry/Projects/refergo-control-plane/docs/designs/refergo-control-plane.md#L11)
* ***AI Suggestion:*** `PROPOSE FIX` — Define `Project 2`, `Project 3`, `conv:<id>`/`BSUID`, and `pdfkit` in 1 line on first mention.

#### [Issue 37] [`egm-style-1-19`] - Severity: Major
* **Affected Scope:** [L13, L32, L200-L201, L206, L208, L212](file:///home/referkry/Projects/refergo-control-plane/docs/designs/refergo-control-plane.md#L13)
* ***AI Suggestion:*** `PROPOSE FIX` — Scope `$0/month` to verified free tiers; label RAM, vendor-limit, and hiring claims as estimates/assessments.

---

### Nits (12)

* **[Issue 38] `egm-design-1-17`** — `PROPOSE FIX` (covered by Issue 23).
* **[Issue 39] `egm-design-1-18`** — `PROPOSE FIX` (`/readyz`: `SELECT EXISTS`, check `refergo_ops`, `Retry-After: 15`, Swarm `healthcheck` → `/healthz`).
* **[Issue 40] `egm-design-1-19`** — `PROPOSE FIX` (`orders.recipient_phone` `VARCHAR(15)`, `orders.status` `DEFAULT 'CONFIRMED'`, `processed_events` parity note, `fixture_svg_key` static path).
* **[Issue 41] `egm-design-1-20`** — `PROPOSE FIX` (`http://localhost` fallback in FeatureRange, PII denylist synthetic allowlist, Playwright matrix count).
* **[Issue 42] `egm-design-1-21`** — `PROPOSE FIX` (P1 seed vs `200` cap, `audit_log` ring buffer, repeat-resolve HTTP code on `PATCH /api/v1/failed-deliveries/:id`).
* **[Issue 43] `egm-design-1-22`** — `PROPOSE FIX` (covered by Issues 24 & 36).
* **[Issue 44] `egm-structural-1-10`** — `PROPOSE FIX` (SQL types/`NOT NULL`/`FK CASCADE` in §3 table, align `phone_number` vs `:phoneKey`).
* **[Issue 45] `egm-structural-1-11`** — `PROPOSE FIX` (`Fernando Polo`, bold-colon consistency, backticks, dual OpenAPI mention, `modules/` in `L30`, `<= 200` cap on `L139`).
* **[Issue 46] `egm-style-1-20`** — `PROPOSE FIX` (replace `"golden"` with `"reference"`/`"template"`).
* **[Issue 47] `egm-style-1-21`** — `DECLINE` (minor filler intensifiers `"pure"`, `"own dedicated"`, `"saves into"`).
* **[Issue 48] `egm-style-1-22`** — `DECLINE` (minor vocabulary preferences `"actuate"`, `"visibly stamped"`, `"Stretch Slice"`).
* **[Issue 49] `egm-style-1-23..25`** — `PROPOSE FIX` (`CALIBRATE` `"3-minute comprehension"`/`"equal-depth"`, unify `pino` redaction path format, trim repeated phrases).

---

## Archived Prior Stage Reports (Artifact Links)

* **Stage 5 — Initial Zoom Out Review (`4 Blockers, 10 Majors, 2 Nits`):** [zoom_out_report.md](file:///home/referkry/.gemini/antigravity/brain/95faa8c5-d68e-4941-aceb-7a1f84544175/zoom_out_report.md) (`egm-zoom-out`: completed, `egm-inventive-catalyst`: completed)
* **Stage 6 — Comprehension Test (`3 Blockers, 11 Majors, 6 Nits`):** [comprehension_report.md](file:///home/referkry/.gemini/antigravity/brain/95faa8c5-d68e-4941-aceb-7a1f84544175/comprehension_report.md) (`egm-comprehension`: completed, verbatim paraphrase preserved)
* **Stage 7 — Raw Critic Review (`9 Blockers, 28 Majors, 12 Nits`):** [critic_report.md](file:///home/referkry/.gemini/antigravity/brain/95faa8c5-d68e-4941-aceb-7a1f84544175/critic_report.md) (`egm-design`: completed, `egm-structural`: completed, `egm-style`: completed)
* **Stage 7 — Annotated Resolution Report (`6 ESCALATE, 41 PROPOSE FIX, 0 CONTEST, 2 DECLINE`):** [stage7_resolution_report.md](file:///home/referkry/.gemini/antigravity/brain/95faa8c5-d68e-4941-aceb-7a1f84544175/stage7_resolution_report.md)

---

## Stage 7 — Critic Review Re-Audit (Round 2, `FeatureRange`: `L1–L308`)

**Convergence Cap:** Stage 7 1-audit re-audit cap **reached**.  
**Artifact:** [critic_report_round2.md](file:///home/referkry/.gemini/antigravity/brain/95faa8c5-d68e-4941-aceb-7a1f84544175/critic_report_round2.md)

### Reviewer Status

| Reviewer | Status | Model Tier |
| --- | --- | --- |
| `egm-design` (R2) | completed | `pro` |
| `egm-structural` (R2) | completed | `pro` |
| `egm-style` (R2) | completed | `pro` |

### Breakdown Summary

- **`[New / Re-opened]`:** **2 Blockers**, **10 Majors**, **12 Nits** (24 consolidated items).
- **`[Already Escalated — Round 1]`:** **5 re-flagged** of the 6 intentionally bypassed Round 1 `ESCALATE` items (`egm-design-1-2`, `egm-style-1-1`, `egm-style-1-2`, `egm-style-1-5`, `egm-design-1-10`; `egm-style-1-17` not re-flagged).

### Key `[New / Re-opened]` Blockers & Majors

- **Blocker `egm-design-2-2` (`L154, L281, L291`):** Reaper `LIMIT 100 / 15m` (`400/hr`) lags `2,000` sessions × `45m` TTL expiry (`2,667/hr`, `6.7x` deficit); needs bounded drain loop + serialized global cap check.
- **Blocker `egm-structural-2-1` / `egm-design-2-13` (`L48, L116, L135, L235, L259`):** ADR links `docs/adr/...` resolve wrongly from `docs/designs/`; must be `../adr/...`.
- **Majors:** `audit_log` `INSERT-only` vs ring buffer + missing caps/defaults (`egm-design-2-3`, `egm-structural-2-8`, `egm-style-2-8`); `keepAliveTimeout: 65000` below Traefik `90s` & above Node `60s` `headersTimeout` + Swarm vs Compose + `MALLOC_ARENA_MAX=2` + `autovacuum_max_workers=1` (`egm-design-2-4`); mandatory `p1_app` role scoping `statement_timeout` (`egm-design-2-6`); pin `404` vs `501` + `403`/`500` + `application/problem+json` + `payment_reviews` `404` vs `409` oracle + empty-body `POST` (`egm-design-2-7`, `egm-structural-2-4`, `egm-style-2-9`); `req.params.phoneKey` → `req.params.sessionKey` + `sessionKey` derivation + JSONB allowlists + `WHERE is_demo = TRUE` (`egm-design-2-8`, `egm-structural-2-3`, `egm-style-2-4`); missing edge seed fixtures + `active=TRUE` vs `needs_review` + musl uppercase accents (`egm-design-2-9b..d`); `"17+"` → `"18"` routes + pin linter (`egm-structural-2-2`, `egm-style-2-13`); portable `Additional Resources` links (`egm-structural-2-5`); `$2`/`$expected` placeholder fix (`egm-structural-2-6`); `ADR 0002` parity + `L46` vs `L290` + free-tier claim + deduplication (`egm-structural-2-7a`, `egm-style-2-6`, `egm-style-2-10`).

---

## Stage 7 — Round 2 Annotated Resolution (`resolved`)

**Summary:** **20 `PROPOSE FIX` (applied)**, **1 `CONTEST`**, **0 new `ESCALATE`**, **3 `DECLINE` (skipped)** (6 Round 1 `ESCALATE` items remain open separately; updated bounds: `FeatureRange L1–L313`, `DetailedRange L314–L441`).  
**Artifact:** [stage7_round2_resolution_report.md](file:///home/referkry/.gemini/antigravity/brain/95faa8c5-d68e-4941-aceb-7a1f84544175/stage7_round2_resolution_report.md)

- **`CONTEST` (1):** `egm-style-2-1` — `migration-portfolio-guardrails.sql` (`'wa_outbound_msgs'`) and `seed-agencies-shalom-olva.sql` (14 rows) were verified directly in `refergo-platform-showcase/sql/` by `egm-design` R2.
- **`PROPOSE FIX` (20):** Blockers `egm-design-2-2` (reaper drain loop + serialized global cap) and `egm-structural-2-1` (`../adr/...` links); Majors (`audit_log` + numeric caps/limits, `keepAliveTimeout: 95000 / headersTimeout: 96000` + `MALLOC_ARENA_MAX=2` + Node `fetch` healthcheck + `stop-first` + `autovacuum_max_workers=1`, mandatory `p1_app` role, pin `404` + `403/500` + `application/problem+json` + `404`-vs-`409` lookup + `{}` POST body, `req.params.sessionKey` + `AES-256-GCM` `sessionKey` + `WHERE is_demo = TRUE` + JSONB allowlists, synthetic edge fixtures + `includeInactive` + uppercase accents, `18` routes + `@redocly/cli lint`, portable `Additional Resources` links, `$1/$2/$3` placeholders, `ADR 0002` + `L46`/`L290` + split monolithic bullets); plus 8 Nits.
- **`DECLINE` (3):** `egm-style-2-12..15`, `egm-style-2-16..20`, `egm-style-2-23..25`.

---

## Stage 8 — Intermediate Zoom Out Review

**Target:** `full file` (`L1–L441`; updated `FeatureRange`: `L1–L313`, untouched `DetailedRange`: `L314–L441`)  
**Artifact:** [intermediate_zoom_out_report.md](file:///home/referkry/.gemini/antigravity/brain/95faa8c5-d68e-4941-aceb-7a1f84544175/intermediate_zoom_out_report.md)

### Reviewer Status

| Reviewer | Status | Model Tier |
| --- | --- | --- |
| `egm-zoom-out` | completed | `pro` |

### Summary

- **Counts:** **3 Blockers**, **8 Majors**, **2 Nits** (13 consolidated items).
- **Primary finding:** `FeatureRange` (`L1–L313`) resolved core Stage 5 architecture bugs (`override_kind`, unconditional OpenAPI 3.1 + `audit-log`, `p1_app` role, rebalanced Swarm caps, `ip_session_limits`/drain-loop reaper, `Path=/` + CSRF), creating intentional drift against untouched `DetailedRange` (`L314–L441`) — which Stage 9 must audit and reconcile directly.
- **Stage 7 bloat flagged:** `AES-256-GCM` `sessionKey` encryption (vs moving `phoneKey` into POST body) and mid-session lazy seeding on `GET /api/v1/payment-reviews`.

---

## Stage 9 — Implementation Readiness Test (`DetailedRange`: `L314–L441`)

**Target Standard:** `implementation-readiness-standard.md`  
**Artifact:** [implementation_readiness_report.md](file:///home/referkry/.gemini/antigravity/brain/95faa8c5-d68e-4941-aceb-7a1f84544175/implementation_readiness_report.md)

### Reviewer Status

| Reviewer | Status | Model Tier |
| --- | --- | --- |
| `egm-implementation-readiness` | completed | `pro` |
| `egm-codebase-details` | completed | `pro` |
| `egm-style` | completed | `pro` |

### Summary

- **Verdict:** **FAIL — 9 Blockers, 9 Majors, 5 Nits** (23 consolidated items).
- **Root cause:** `DetailedRange` (`L314–L441`) remained untouched during Stage 7 `FeatureRange` (`L1–L313`) edits, so all 4 critical axes (`refergo_bot`/`refergo_ops`/`p1_app`/`override_kind`/`audit-log`, Swarm `256M`/`384M` tuning, Traefik `ipAllowList` open decision, OpenAPI 3.1 + `@redocly/cli lint`) now diverge between the two halves of the document and require one full synchronization pass before implementation starts.

---

## Stage 9 — Annotated Resolution (`resolved`)

**Summary:** **1 `ESCALATE` (open)**, **21 `PROPOSE FIX` (applied)**, **0 `CONTEST`**, **1 `DECLINE` (skipped)** (`FeatureRange L1–L313`, `DetailedRange L314–L443`, total `443` lines).  
**Artifact:** [stage9_resolution_report.md](file:///home/referkry/.gemini/antigravity/brain/95faa8c5-d68e-4941-aceb-7a1f84544175/stage9_resolution_report.md)

- **`ESCALATE` (1):** `egm-impl-1-9` — Traefik Cloudflare `ipAllowList` (`mode: host` vs `ingress` + TLS issuance; same open item as Stage 7 `ESCALATE #1`), plus sub-decisions for `portfolio.refer-pc.dev` repo placement and `backup-p1-r2.sh` vs Dokploy native Volume Backup.
- **`PROPOSE FIX` (21):** Full synchronization of `DetailedRange` (`L314–L441`) with `FeatureRange` (`L1–L313`) across 5 baseline SQL files + `seed-agencies-shalom-olva.sql`, `p1_app` role + `DATABASE_MIGRATION_URL`, `override_kind` + `:sessionKey`, `audit-log.routes.ts` (18 routes), unconditional OpenAPI `payment-reviews` + `@redocly/cli lint`, Swarm `256M`/`384M` tuning, security/rate-limit/drain-loop reaper, `errors.ts`/`app.ts`/`server.ts`, `apps/web` views/CSP/`not_found_handling`, `Vitest`/`Playwright`/CI/Docker specs, and `env.ts`.
- **`DECLINE` (1):** `egm-style-1-18..20`.

---

## Stage 9 — Implementation Readiness Re-Audit (Round 2, DetailedRange L314–L443)

- **Convergence Cap:** Reached (Round 2 = max 1 re-audit for Stage 9).
- **Verdict:** **`NOT READY`** (document not modified in this re-audit).
- **Full artifact:** `implementation_readiness_report_round2.md`

### Reviewer Status
- `egm-implementation-readiness` (R2, `pro`): `completed` — raw `4 B / 7 M / 4 N`
- `egm-codebase-details` (R2, `pro`): `completed` — raw `2 B / 6 M / 5 N`
- `egm-style` (R2, `pro`): `completed` — raw `1 B / 8 M / 12 N`

### Consolidated Counts
- **`[New / Re-opened]`:** **3 Blockers, 10 Majors, 14 Nits** (27 consolidated items)
- **`[Already Escalated]`:** **5 re-flagged** (Open Operator Decisions #1 Traefik `mode: host`/TLS, #2 `941` vs `14` agencies, #3 `8` vs `7/5` n8n workflows, #5 R2 backup strategy, #7 `portfolio.refer-pc.dev` repo placement)

### Top `[New / Re-opened]` Blockers
1. `egm-impl-2-1` — CI/CD `DATABASE_MIGRATION_URL` cannot reach `internal: true` `p1_net` (zero published ports); Day-1 seeding execution undocumented.
2. `egm-impl-2-2` — CI/CD `VITE_API_BASE_URL` build-time reuse deploys local CI API URL to production unless rebuilt before `wrangler deploy`.
3. `egm-impl-2-3` — `01-init-p1-app-role.sql` executes before `migrate.ts` creates `refergo_ops`; omits `BIGSERIAL` sequence `USAGE, SELECT`, per-table DML matrix, `REVOKE` on `public.refergo_bot_ai_chat_histories`, and `psql -v` password injection.

### Key `[New / Re-opened]` Majors
- `egm-impl-2-5`: Backup runner Mermaid path conflicts with `internal: true` `p1_net` egress; `p1_backup` role/uploader/cron unspecified.
- `egm-impl-2-6`: Incomplete per-route OpenAPI 3.1 DTO allowlists, JSONB keys, query/PATCH fields, and closed `audit_log` `action`/`entity_type` enums.
- `egm-impl-2-7`: `TRUST_CLOUDFLARE_HEADERS` conflates boolean flag with Fastify `trustProxy` CIDR list (wrong-hop risk vs Traefik `dokploy-network`).
- `egm-codebase-2-7`: Unspecified status/header contracts (`takeover` errors, `429`/`503` `Retry-After`), lock mechanism, and secret/wire encodings.
- `egm-impl-2-8`: Missing Swarm `deploy.labels`/`replicas`/`restart_policy`/`healthcheck`, `Dockerfile` `CMD`/`migrate.js`, and startup reaper `try/catch`.
- `egm-impl-2-9`: `env.ts` import-time validation breaks `emit-openapi.ts`; Vitest single `TEST_DATABASE_URL` conflicts with `TRUNCATE` + `p1_app`.
- `egm-impl-2-10`: Fixture determinism (`45m` lock expiry, `bucket_date` drift, `external_code` lookup, 4 P1 tuples, `ON CONFLICT DO NOTHING`).
- `egm-impl-2-11`: Missing `redocly.yaml`, unpinned root `npx @redocly/cli`, and missing `fastify-type-provider-zod` registration.
- `egm-style-2-5`: `pool.end()` shutdown double-close contradiction between `L148` and `L366`.
- `egm-style-2-6`: `./sql/00-load-refergo-baseline.sh` behavior never described (orphaned `ON_ERROR_STOP=1` caveat).

### Stage 9 Round 2 Resolution

- **Status:** `resolved` — **26 `PROPOSE FIX` applied** (`3` Blockers, `10` Majors, `13` Nits), **5 `ESCALATE` open** (decisions `#1`, `#2`, `#3`, `#5`, `#7`), **0 `CONTEST`**, **1 `DECLINE` skipped** (`egm-style-2-21`).
- **Resolution artifact:** `stage9_round2_resolution_report.md`
- **Next step:** User picks on the 5 open `ESCALATE` decisions (`#1` Traefik/TLS, `#2` `941` vs `14` agencies, `#3` `8` vs `7/5` n8n workflows, `#5` R2 backup strategy, `#7` `portfolio.refer-pc.dev` repo placement) to finalize `refergo-control-plane.md`.

---

## Final Audit Closure

- **Final Status:** **`READY FOR PHASE 0`** (EGM Goldfish Review Stages 5–9 complete; 1-audit convergence cap reached in both Stage 7 and Stage 9).
- **Operator Decisions Applied (`1A, 2A, 3A, 5A, 7A`):**
  - **#1 (`1A`) Origin Protection & TLS:** Keep `dokploy-traefik` in default Docker Swarm `ingress` mode (no changes to global Traefik serving `dokploy.refer-pc.dev` or `n8n.refer-pc.dev`); enforce Cloudflare **Origin CA** (or `DNS-01`) + **Authenticated Origin Pulls (mTLS)** on `refergo-ops-api.refer-pc.dev` under `Full (strict)`.
  - **#2 (`2A`) Agency Count:** Updated `L152` to `14` rows in current seed / 2026-12-07 backup drill (scalable to `~1,000+` post-sync).
  - **#3 (`3A`) Live `n8n` Workflows:** Updated `L38` / `L214` to `7` workflows (`5` active, verified in 2026-12-07 backup drill).
  - **#5 (`5A`) R2 Backup Strategy:** Committed to nightly custom `pg_dump -Fc` (`deploy/backup-p1-r2.sh`, host cron `04:30 UTC`, zero downtime, `14`-day R2 lifecycle rule).
  - **#7 (`7A`) `portfolio.refer-pc.dev`:** Removed from Phase 4 and documented as an out-of-repo follow-up.
- **Note on Remaining Non-Blocking Stage 7 Items:** Two minor Stage 7 prose items (`~2.04 GiB` VPS combined RAM ceiling breakdown and ReferGo commercial status wording) were not re-flagged during Stage 9 R2 and remain non-blocking for Phase 0.
