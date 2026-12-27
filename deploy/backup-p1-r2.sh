#!/usr/bin/env bash
# Nightly logical backup of p1-postgres to Cloudflare R2 (custom format pg_dump -Fc).
# Intended host cron (UTC, avoiding n8n's 04:00 UTC volume backup):
#   30 4 * * * /opt/refergo-control-plane/deploy/backup-p1-r2.sh >> /var/log/p1-backup.log 2>&1
#
# Required environment variables (store in root-only env file, never in git):
#   R2_ENDPOINT             e.g. https://<ACCOUNT_ID>.r2.cloudflarestorage.com
#   R2_BUCKET               default: dokploy-backups-refer
#   R2_ACCESS_KEY_ID        Cloudflare R2 Account API Token Access Key ID
#   R2_SECRET_ACCESS_KEY    Cloudflare R2 Account API Token Secret Access Key
#   P1_BACKUP_PASSWORD      password for least-privilege read-only p1_backup role
#
# Optional environment variables:
#   P1_POSTGRES_CONTAINER   container name or ID (auto-detected if unset)
#   P1_DB_NAME              default: refergo_control_plane
#   R2_PREFIX               default: refergo-control-plane/p1-postgres
#
# Retention:
#   14-day retention is enforced via a Cloudflare R2 bucket lifecycle rule on
#   bucket `dokploy-backups-refer` scoped to prefix `refergo-control-plane/p1-postgres/`.

set -euo pipefail

: "${R2_ENDPOINT:?R2_ENDPOINT is required}"
: "${R2_ACCESS_KEY_ID:?R2_ACCESS_KEY_ID is required}"
: "${R2_SECRET_ACCESS_KEY:?R2_SECRET_ACCESS_KEY is required}"
: "${P1_BACKUP_PASSWORD:?P1_BACKUP_PASSWORD is required}"

R2_BUCKET="${R2_BUCKET:-dokploy-backups-refer}"
R2_PREFIX="${R2_PREFIX:-refergo-control-plane/p1-postgres}"
P1_DB_NAME="${P1_DB_NAME:-refergo_control_plane}"

if [[ -n "${P1_POSTGRES_CONTAINER:-}" ]]; then
  CONTAINER_ID="${P1_POSTGRES_CONTAINER}"
else
  CONTAINER_ID="$(docker ps --filter 'name=p1-postgres' --filter 'status=running' --format '{{.ID}}' | head -n 1)"
fi

if [[ -z "${CONTAINER_ID}" ]]; then
  echo "[$(date -u +%Y-%m-%dT%H:%M:%SZ)] ERROR: No running p1-postgres container found." >&2
  exit 1
fi

TIMESTAMP="$(date -u +%Y-%m-%dT%H-%M-%SZ)"
OBJECT_KEY="${R2_PREFIX}/p1-postgres-${TIMESTAMP}.dump"
TMP_DUMP="$(mktemp -t p1-postgres-XXXXXX.dump)"

cleanup() {
  rm -f "${TMP_DUMP}"
}
trap cleanup EXIT

echo "[$(date -u +%Y-%m-%dT%H:%M:%SZ)] Starting pg_dump -Fc from container ${CONTAINER_ID} (db=${P1_DB_NAME})..."

docker exec \
  -e PGPASSWORD="${P1_BACKUP_PASSWORD}" \
  "${CONTAINER_ID}" \
  pg_dump -Fc -U p1_backup -d "${P1_DB_NAME}" \
  > "${TMP_DUMP}"

# Zero-byte archive safeguard.
if [[ ! -s "${TMP_DUMP}" ]]; then
  echo "[$(date -u +%Y-%m-%dT%H:%M:%SZ)] ERROR: Backup archive is empty (0 bytes); aborting upload." >&2
  exit 1
fi

# Verify custom-format archive TOC is readable.
docker exec -i "${CONTAINER_ID}" pg_restore --list < "${TMP_DUMP}" > /dev/null

ARCHIVE_BYTES="$(wc -c < "${TMP_DUMP}" | tr -d ' ')"

if command -v aws >/dev/null 2>&1; then
  AWS_ACCESS_KEY_ID="${R2_ACCESS_KEY_ID}" \
  AWS_SECRET_ACCESS_KEY="${R2_SECRET_ACCESS_KEY}" \
  AWS_DEFAULT_REGION="auto" \
    aws s3 cp "${TMP_DUMP}" "s3://${R2_BUCKET}/${OBJECT_KEY}" \
      --endpoint-url "${R2_ENDPOINT}" \
      --only-show-errors
elif command -v rclone >/dev/null 2>&1; then
  RCLONE_CONFIG_R2_TYPE="s3" \
  RCLONE_CONFIG_R2_PROVIDER="Cloudflare" \
  RCLONE_CONFIG_R2_ACCESS_KEY_ID="${R2_ACCESS_KEY_ID}" \
  RCLONE_CONFIG_R2_SECRET_ACCESS_KEY="${R2_SECRET_ACCESS_KEY}" \
  RCLONE_CONFIG_R2_ENDPOINT="${R2_ENDPOINT}" \
  RCLONE_CONFIG_R2_ACL="private" \
    rclone copyto "${TMP_DUMP}" "r2:${R2_BUCKET}/${OBJECT_KEY}"
else
  echo "[$(date -u +%Y-%m-%dT%H:%M:%SZ)] ERROR: Neither 'aws' nor 'rclone' is installed on the host." >&2
  exit 1
fi

echo "[$(date -u +%Y-%m-%dT%H:%M:%SZ)] SUCCESS: Uploaded ${ARCHIVE_BYTES} bytes to s3://${R2_BUCKET}/${OBJECT_KEY}"
