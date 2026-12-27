# Operations Runbook — ReferGo Control Plane

Operational procedures for deploying, seeding, securing, backing up, rotating secrets, rolling back, and restoring `refergo-control-plane` (`p1-api` + `p1-postgres` on Dokploy Docker Swarm; SPA on Cloudflare Workers Static Assets).

> **Security invariant:** Never store real secrets, passwords, private TLS keys, SSH keys, or customer PII in this repository or in `p1-postgres`. `p1-postgres` stays exclusively on the internal `p1_net` overlay network with zero published host ports and no shared network or credentials with production `n8nwithpostgres`.

---

## 1. Day-1 Database Seeding & Role Setup

Execute steps in strict order against `p1-postgres` (never against production `n8nwithpostgres`). Keep passwords in a root-only host env file (e.g., `/etc/refergo-control-plane/migration.env`, `chmod 600`).

```bash
# Identify the running p1-postgres container ID on the VPS
PG_CONTAINER="$(docker ps --filter 'name=p1-postgres' --filter 'status=running' --format '{{.ID}}' | head -n 1)"
test -n "$PG_CONTAINER"

# Load owner DSN and role passwords from root-only env file
set -a
source /etc/refergo-control-plane/migration.env
set +a
# Expected variables:
#   DATABASE_MIGRATION_URL=postgresql://postgres:<OWNER_PW>@p1-postgres:5432/refergo_control_plane
#   P1_APP_PASSWORD=<STRONG_RANDOM_PASSWORD>
#   P1_BACKUP_PASSWORD=<STRONG_RANDOM_PASSWORD>
#   P1_NET_NAME=<swarm_stack_p1_net_name>
#   IMAGE_REF=ghcr.io/<owner>/refergo-control-plane:<git-sha>
```

1.  **Load ReferGo baseline SQL (5 ordered migrations + agency seed + synthetic demo fixtures):**

    ```bash
    docker run --rm --network "${P1_NET_NAME}" \
      -v /opt/refergo-control-plane/sql:/sql:ro \
      -e DATABASE_MIGRATION_URL="${DATABASE_MIGRATION_URL}" \
      postgres:17-alpine \
      sh -eu -c 'apk add --no-cache bash >/dev/null && bash /sql/00-load-refergo-baseline.sh'
    ```

2.  **Create least-privilege `p1_app` and read-only `p1_backup` roles (pre-migration):**

    ```bash
    docker run --rm --network "${P1_NET_NAME}" \
      -v /opt/refergo-control-plane/sql:/sql:ro \
      postgres:17-alpine \
      psql "${DATABASE_MIGRATION_URL}" \
        -v ON_ERROR_STOP=1 \
        -v app_password="${P1_APP_PASSWORD}" \
        -v backup_password="${P1_BACKUP_PASSWORD}" \
        -f /sql/01-init-p1-app-role.sql
    ```

3.  **Run Drizzle `refergo_ops` migrations out-of-band (in-network, never exposing port 5432):**

    ```bash
    docker pull "${IMAGE_REF}"
    docker run --rm --network "${P1_NET_NAME}" \
      --env-file /etc/refergo-control-plane/migration.env \
      "${IMAGE_REF}" node dist/db/migrate.js
    ```

4.  **Apply post-migration `refergo_ops` grants to `p1_app` and `p1_backup`:**

    ```bash
    docker run --rm --network "${P1_NET_NAME}" \
      -v /opt/refergo-control-plane/sql:/sql:ro \
      postgres:17-alpine \
      psql "${DATABASE_MIGRATION_URL}" \
        -v ON_ERROR_STOP=1 \
        -f /sql/02-grant-p1-app-ops.sql
    ```

5.  **Verify readiness & isolation:**

    - Confirm `p1_app` can `SELECT` from `refergo_bot.agencies` and cannot `INSERT`/`UPDATE`/`DELETE` on `refergo_bot.*` or `SELECT` from `public.refergo_bot_ai_chat_histories`.
    - Confirm `docker port "${PG_CONTAINER}"` returns empty output (zero published host ports).
    - Confirm `GET https://refergo-ops-api.refer-pc.dev/healthz` and `/readyz` return `HTTP 200`.

---

## 2. Host Cron Jobs

### 2.1 Synthetic Timestamp Refresher (`refresh-demo-timestamps.sh`)

Keeps only the synthetic `45m`-locked `bot_sessions` row and synthetic `rate_limits.bucket_date` (`America/Lima`) current without relaxing `p1_app` read-only permissions.

```cron
*/30 * * * * /opt/refergo-control-plane/deploy/refresh-demo-timestamps.sh >> /var/log/p1-refresh-demo.log 2>&1
```

Make sure the script is executable (`chmod +x /opt/refergo-control-plane/deploy/refresh-demo-timestamps.sh`). If PostgreSQL requires a password on local sockets, set `P1_DB_OWNER_PASSWORD` via a root-only wrapper sourcing `/etc/refergo-control-plane/cron.env` (`chmod 600`).

### 2.2 Nightly R2 Backup (`backup-p1-r2.sh`)

Runs `pg_dump -Fc -U p1_backup` via `docker exec` at `04:30 UTC` (30 minutes after `n8n`'s `04:00 UTC` volume backup), validates non-zero size and readable TOC (`pg_restore --list`), and uploads to Cloudflare R2 `dokploy-backups-refer` under `refergo-control-plane/p1-postgres/` with zero container downtime.

```cron
30 4 * * * /bin/bash -c 'set -a && source /etc/refergo-control-plane/backup.env && set +a && /opt/refergo-control-plane/deploy/backup-p1-r2.sh' >> /var/log/p1-backup.log 2>&1
```

Required variables in `/etc/refergo-control-plane/backup.env` (`chmod 600`):

- `R2_ENDPOINT=https://<ACCOUNT_ID>.r2.cloudflarestorage.com`
- `R2_BUCKET=dokploy-backups-refer`
- `R2_ACCESS_KEY_ID=<R2_ACCOUNT_TOKEN_ACCESS_KEY>`
- `R2_SECRET_ACCESS_KEY=<R2_ACCOUNT_TOKEN_SECRET_KEY>`
- `P1_BACKUP_PASSWORD=<P1_BACKUP_ROLE_PASSWORD>`

**Retention policy:** Configure a Cloudflare R2 bucket lifecycle rule on `dokploy-backups-refer` scoped to prefix `refergo-control-plane/p1-postgres/` to delete objects older than **14 days**.

---

## 3. Cloudflare Origin CA / `DNS-01` & Authenticated Origin Pulls (mTLS)

`dokploy-traefik` MUST remain in default Docker Swarm `ingress` mode (do **not** switch ports to `mode: host` and do **not** rely on Traefik `ipAllowList`, which sees the Swarm ingress VIP rather than real client IPs). Origin protection is enforced via TLS + client certificate authentication on `refergo-ops-api.refer-pc.dev`:

1.  **Cloudflare DNS & SSL/TLS:**
    - Create `A` record `refergo-ops-api.refer-pc.dev` -> `<VPS_IP>` with Proxy status **Proxied** (orange cloud).
    - Keep zone SSL/TLS mode on **Full (strict)**.
    - Enable **Authenticated Origin Pulls** (zone-level or per-hostname) in Cloudflare (`SSL/TLS -> Origin Server -> Authenticated Origin Pulls`).
2.  **Origin Certificate (choose one):**
    - **Recommended — Cloudflare Origin CA:** Issue an Origin CA certificate covering `refergo-ops-api.refer-pc.dev` (e.g., 15-year validity, or shorter with calendar reminder). Store cert/key on the VPS outside git (`chmod 600` on key).
    - **Alternative — Let's Encrypt `DNS-01`:** Configure Traefik DNS challenge via Cloudflare API token (scoped to `Zone:DNS:Edit` on `refer-pc.dev`).
3.  **Traefik dynamic file config (`cloudflare-aop@file`):**
    Mount the Origin CA cert/key and Cloudflare Authenticated Origin Pulls root CA bundle in Traefik's dynamic configuration directory (e.g., `/etc/dokploy/traefik/dynamic/refergo-ops-aop.yml`):

    ```yaml
    tls:
      certificates:
        - certFile: /etc/dokploy/traefik/certs/refergo-ops-origin.pem
          keyFile: /etc/dokploy/traefik/certs/refergo-ops-origin.key
      options:
        cloudflare-aop:
          minVersion: VersionTLS12
          clientAuth:
            caFiles:
              - /etc/dokploy/traefik/certs/cloudflare-aop-ca.pem
            clientAuthType: RequireAndVerifyClientCert
    ```

    The service labels in `deploy/docker-compose.swarm.yml` bind this profile using `traefik.http.routers.p1-api.tls.options=cloudflare-aop@file`.
4.  **Verify direct-origin bypass is blocked:**

    ```bash
    # Must fail the mTLS handshake (or return non-200) without Cloudflare's client cert
    curl -i --resolve "refergo-ops-api.refer-pc.dev:443:<VPS_IP>" \
      https://refergo-ops-api.refer-pc.dev/healthz

    # Must return HTTP 200 through Cloudflare proxy
    curl -i https://refergo-ops-api.refer-pc.dev/healthz
    curl -i https://refergo-ops-api.refer-pc.dev/readyz
    ```

5.  **Certificate renewal & expiry tracking:**
    - Record certificate `notAfter` dates after provisioning:
      ```bash
      openssl x509 -in /etc/dokploy/traefik/certs/refergo-ops-origin.pem -noout -enddate
      openssl x509 -in /etc/dokploy/traefik/certs/cloudflare-aop-ca.pem -noout -enddate
      ```
    - Set a calendar reminder 30 days before expiry. If rotating Cloudflare's AOP CA bundle, install the new CA alongside the old one temporarily, reload Traefik, verify proxied requests succeed, then remove the old CA.

---

## 4. GHCR `:<git-sha>` Rollback Procedure

All `refergo_ops` migrations MUST remain additive and backward-compatible with at least the immediately preceding release so rollbacks require zero destructive down-migrations.

1.  Identify the last known-good commit SHA from GitHub Actions (`CI & Deploy`) or GHCR package tags.
2.  In Dokploy (Swarm stack `refergo-control-plane`), set `IMAGE_TAG=<previous-good-git-sha>` and trigger redeploy (uses `order: stop-first`, `stop_grace_period: 15s`).
    Or directly on the VPS if required:
    ```bash
    IMAGE_TAG=<previous-good-git-sha> docker service update \
      --image "ghcr.io/<owner>/refergo-control-plane:<previous-good-git-sha>" \
      <stack_name>_p1-api
    ```
3.  Verify health and resource headroom:
    ```bash
    curl -fsS https://refergo-ops-api.refer-pc.dev/healthz
    curl -fsS https://refergo-ops-api.refer-pc.dev/readyz
    docker stats --no-stream
    docker service ps <stack_name>_p1-api --no-trunc
    ```
    Confirm zero OOM kills (`exit 137`) and memory stays below `256MiB` (`p1-api`) and `384MiB` (`p1-postgres`).

---

## 5. Secret Rotation

Generate 64-character hex (32-byte) secrets with:

```bash
openssl rand -hex 32
```

### 5.1 `DEMO_COOKIE_SECRET` (zero-downtime dual-key rotation)

1.  Move the current `DEMO_COOKIE_SECRET` into `DEMO_COOKIE_SECRET_PREVIOUS`.
2.  Set `DEMO_COOKIE_SECRET` to a freshly generated 64-char hex secret.
3.  Redeploy `p1-api` in Dokploy. Active visitor cookies remain valid and are transparently re-signed on next `POST /api/v1/sandbox/session`.
4.  After at least `45` minutes (`SESSION_TTL_MINUTES`), clear `DEMO_COOKIE_SECRET_PREVIOUS` and redeploy.

### 5.2 `SESSION_KEY_SECRET` (zero-downtime dual-key rotation)

1.  Move the current `SESSION_KEY_SECRET` into `SESSION_KEY_SECRET_PREVIOUS`.
2.  Set `SESSION_KEY_SECRET` to a freshly generated 64-char hex secret.
3.  Redeploy `p1-api`. Existing encrypted `:sessionKey` tokens continue decrypting via the previous key while new listings encrypt with the active key.
4.  After at least `45` minutes (plus polling buffer), clear `SESSION_KEY_SECRET_PREVIOUS` and redeploy.

### 5.3 `IP_HASH_SECRET`

1.  Generate a new 64-char hex secret and update `IP_HASH_SECRET` in Dokploy.
2.  Redeploy `p1-api`. Existing hourly IP buckets in `refergo_ops.ip_session_limits` expire naturally within 1 hour (or reset cleanly via the reaper).

### 5.4 `p1_app` & `p1_backup` Database Passwords

1.  Rotate the role password in `p1-postgres`:
    ```bash
    docker exec -it "${PG_CONTAINER}" psql -U postgres -d refergo_control_plane \
      -v ON_ERROR_STOP=1 \
      -c "ALTER ROLE p1_app WITH PASSWORD '<NEW_PASSWORD>';"
    ```
2.  Update `DATABASE_URL` in Dokploy and immediately redeploy `p1-api`.
3.  For `p1_backup`, rotate the role password in PostgreSQL, update `P1_BACKUP_PASSWORD` in `/etc/refergo-control-plane/backup.env`, and run a manual test of `deploy/backup-p1-r2.sh`.

---

## 6. Disposable `pg_restore` Verification Drill

Run periodically (and after initial deploy) on the VPS or locally against an isolated container with **no network** (`--network none`).

```bash
# 1. Download a recent dump from R2 (example using aws CLI)
AWS_ACCESS_KEY_ID="$R2_ACCESS_KEY_ID" \
AWS_SECRET_ACCESS_KEY="$R2_SECRET_ACCESS_KEY" \
AWS_DEFAULT_REGION="auto" \
  aws s3 cp \
    "s3://dokploy-backups-refer/refergo-control-plane/p1-postgres/<ARCHIVE>.dump" \
    /tmp/drill.dump \
    --endpoint-url "$R2_ENDPOINT"

# 2. Boot disposable postgres:17-alpine with zero network access
docker run -d --name p1-restore-drill --network none \
  -e POSTGRES_DB=refergo_restore_test \
  -e POSTGRES_USER=postgres \
  -e POSTGRES_PASSWORD=drill_only_password \
  postgres:17-alpine

# Wait until ready
until docker exec p1-restore-drill pg_isready -U postgres -d refergo_restore_test; do sleep 1; done

# 3. Restore custom-format archive (roles may differ; restore schema + data cleanly)
docker exec -i p1-restore-drill \
  pg_restore -U postgres -d refergo_restore_test \
    --no-owner --no-privileges --exit-on-error \
  < /tmp/drill.dump

# 4. Verify schemas, tables, and row counts match pre-dump expectations
docker exec p1-restore-drill psql -U postgres -d refergo_restore_test -c "\dn" -c "
  SELECT 'refergo_bot.agencies' AS tbl, count(*) FROM refergo_bot.agencies
  UNION ALL SELECT 'refergo_bot.orders', count(*) FROM refergo_bot.orders
  UNION ALL SELECT 'refergo_bot.bot_sessions', count(*) FROM refergo_bot.bot_sessions
  UNION ALL SELECT 'refergo_bot.ai_escalations', count(*) FROM refergo_bot.ai_escalations
  UNION ALL SELECT 'refergo_bot.failed_deliveries', count(*) FROM refergo_bot.failed_deliveries
  UNION ALL SELECT 'refergo_bot.agency_sync_runs', count(*) FROM refergo_bot.agency_sync_runs
  UNION ALL SELECT 'refergo_ops.demo_sessions', count(*) FROM refergo_ops.demo_sessions;
"

# 5. Clean up disposable container and archive
docker rm -f p1-restore-drill
rm -f /tmp/drill.dump
```
