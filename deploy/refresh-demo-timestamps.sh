#!/usr/bin/env bash
# Keeps synthetic demo timestamps fresh so CUJ 2 (45m takeover lock preservation)
# and America/Lima rate-limit metrics stay perpetually live without relaxing
# p1_app's read-only grants on refergo_bot.
#
# Intended host cron (every 30 minutes):
#   */30 * * * * /opt/refergo-control-plane/deploy/refresh-demo-timestamps.sh >> /var/log/p1-refresh-demo.log 2>&1
#
# Optional environment variables:
#   P1_POSTGRES_CONTAINER   container name or ID (auto-detected if unset)
#   P1_DB_NAME              default: refergo_control_plane
#   P1_DB_OWNER_USER        default: postgres
#   P1_DB_OWNER_PASSWORD    optional password if local socket trust is disabled

set -euo pipefail

P1_DB_NAME="${P1_DB_NAME:-refergo_control_plane}"
P1_DB_OWNER_USER="${P1_DB_OWNER_USER:-postgres}"

if [[ -n "${P1_POSTGRES_CONTAINER:-}" ]]; then
  CONTAINER_ID="${P1_POSTGRES_CONTAINER}"
else
  CONTAINER_ID="$(docker ps --filter 'name=p1-postgres' --filter 'status=running' --format '{{.ID}}' | head -n 1)"
fi

if [[ -z "${CONTAINER_ID}" ]]; then
  echo "[$(date -u +%Y-%m-%dT%H:%M:%SZ)] ERROR: No running p1-postgres container found." >&2
  exit 1
fi

DOCKER_ENV_ARGS=()
if [[ -n "${P1_DB_OWNER_PASSWORD:-}" ]]; then
  DOCKER_ENV_ARGS+=(-e "PGPASSWORD=${P1_DB_OWNER_PASSWORD}")
fi

docker exec -i "${DOCKER_ENV_ARGS[@]}" "${CONTAINER_ID}" \
  psql -v ON_ERROR_STOP=1 -U "${P1_DB_OWNER_USER}" -d "${P1_DB_NAME}" <<'SQL'
BEGIN;

-- Refresh only the synthetic 45m-locked bot_sessions row (never touch unpaused rows).
UPDATE refergo_bot.bot_sessions
SET
  human_takeover_until = NOW() + INTERVAL '45 minutes',
  updated_at = NOW()
WHERE phone_number = 'conv:demo-locked-45m';

-- Refresh only synthetic rate_limits rows to the current America/Lima bucket date
-- while avoiding PK collisions if a row for today already exists.
UPDATE refergo_bot.rate_limits AS rl
SET
  bucket_date = (NOW() AT TIME ZONE 'America/Lima')::date,
  updated_at = NOW()
WHERE rl.phone_number = 'conv:demo-rate-bucket'
  AND rl.bucket_date < (NOW() AT TIME ZONE 'America/Lima')::date
  AND NOT EXISTS (
    SELECT 1
    FROM refergo_bot.rate_limits AS existing
    WHERE existing.phone_number = rl.phone_number
      AND existing.metric = rl.metric
      AND existing.bucket_date = (NOW() AT TIME ZONE 'America/Lima')::date
  );

COMMIT;
SQL

echo "[$(date -u +%Y-%m-%dT%H:%M:%SZ)] SUCCESS: Refreshed synthetic 45m takeover lock and America/Lima rate_limits bucket_date."
