#!/usr/bin/env bash
set -euo pipefail

# Loads ReferGo's 5 ordered baseline SQL migrations plus agency and synthetic demo seeds.
# Requires DATABASE_MIGRATION_URL (owner DSN) in the environment.

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

if [[ -z "${DATABASE_MIGRATION_URL:-}" ]]; then
  echo "ERROR: DATABASE_MIGRATION_URL must be set to the owner/migration PostgreSQL DSN." >&2
  exit 1
fi

SQL_FILES=(
  "${SCRIPT_DIR}/baseline/01-schema-refergo-bot.sql"
  "${SCRIPT_DIR}/baseline/02-migration-agencies-sync.sql"
  "${SCRIPT_DIR}/baseline/03-migration-ai-advisor.sql"
  "${SCRIPT_DIR}/baseline/04-migration-living-showcase.sql"
  "${SCRIPT_DIR}/baseline/05-migration-portfolio-guardrails.sql"
  "${SCRIPT_DIR}/seeds/seed-agencies-shalom-olva.sql"
  "${SCRIPT_DIR}/seeds/demo-baseline.sql"
)

for sql_file in "${SQL_FILES[@]}"; do
  if [[ ! -f "$sql_file" ]]; then
    echo "ERROR: Missing required SQL file: ${sql_file}" >&2
    exit 1
  fi
  echo "Applying ${sql_file}..."
  psql "${DATABASE_MIGRATION_URL}" -v ON_ERROR_STOP=1 -f "$sql_file"
done

echo "ReferGo baseline SQL migrations and seeds applied successfully."
