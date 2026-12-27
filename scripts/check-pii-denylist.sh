#!/usr/bin/env bash
set -euo pipefail

# Scans repository files for accidental unmasked PII or hardcoded credentials.
# Explicit synthetic fixture allowlist:
#   - Synthetic DNI: 12345678
#   - Masked phone formats containing '*' or 'X' (e.g. +519***0001, 9***00011)

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$REPO_ROOT"

if git rev-parse --is-inside-work-tree >/dev/null 2>&1; then
  # Scan tracked + untracked non-ignored files
  mapfile -d '' FILES < <(git ls-files -z --cached --others --exclude-standard)
else
  mapfile -d '' FILES < <(find . -type f \
    -not -path './.git/*' \
    -not -path '*/node_modules/*' \
    -not -path '*/dist/*' \
    -not -path '*/coverage/*' \
    -not -path '*/playwright-report/*' \
    -not -path '*/test-results/*' \
    -not -path '*/.wrangler/*' \
    -print0)
fi

FILTERED_FILES=()
for f in "${FILES[@]}"; do
  rel="${f#./}"
  case "$rel" in
    pnpm-lock.yaml|scripts/check-pii-denylist.sh|docs/designs/*|*Private*.md|.env|.env.*)
      if [[ "$rel" != ".env.example" ]]; then
        continue
      fi
      ;;
    *.png|*.jpg|*.jpeg|*.gif|*.webp|*.ico|*.woff|*.woff2|*.pdf|*.zip|*.tar|*.gz|*.dump)
      continue
      ;;
  esac
  if [[ -f "$rel" ]]; then
    FILTERED_FILES+=("$rel")
  fi
done

if [[ ${#FILTERED_FILES[@]} -eq 0 ]]; then
  echo "check-pii-denylist: no files to scan."
  exit 0
fi

FAIL=0

report_matches() {
  local label="$1"
  local output="$2"
  if [[ -n "$output" ]]; then
    echo "[PII/SECRET VIOLATION] ${label}:"
    echo "$output"
    FAIL=1
  fi
}

# 1. Unmasked Peruvian mobile numbers (+519XXXXXXXX or 519XXXXXXXX)
MATCHES="$(grep -rnE --binary-files=without-match '(\+?51[[:space:]-]?9[0-9]{2}[[:space:]-]?[0-9]{3}[[:space:]-]?[0-9]{3})' "${FILTERED_FILES[@]}" || true)"
report_matches "Unmasked Peruvian phone number (+51/51)" "$MATCHES"

# 2. DNI literals other than synthetic allowlist (12345678 / 00000000)
MATCHES="$(grep -rniE --binary-files=without-match '\bdni\b[[:space:]:="''-]{1,6}[0-9]{8}\b' "${FILTERED_FILES[@]}" \
  | grep -vE '(12345678|00000000)' || true)"
report_matches "Non-synthetic DNI literal" "$MATCHES"

# 3. Private keys and common cloud/API token prefixes
MATCHES="$(grep -rnE --binary-files=without-match '(BEGIN (RSA |EC |DSA |OPENSSH )?PRIVATE KEY|AKIA[0-9A-Z]{16}|ghp_[A-Za-z0-9]{36}|github_pat_[A-Za-z0-9_]{22,}|sk-[A-Za-z0-9]{32,}|xox[baprs]-[A-Za-z0-9-]{10,})' "${FILTERED_FILES[@]}" || true)"
report_matches "Hardcoded secret or private key" "$MATCHES"

if [[ "$FAIL" -ne 0 ]]; then
  echo "check-pii-denylist: FAILED."
  exit 1
fi

echo "check-pii-denylist: OK (${#FILTERED_FILES[@]} files scanned)."
