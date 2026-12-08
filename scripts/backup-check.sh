#!/usr/bin/env bash
# Proves a backup restores (Stage 17's "done when"): backs up the database, restores it into
# a fresh scratch database, and checks every table has the same number of rows. The scratch
# database is dropped afterwards. Your database is only read.
#
#   scripts/backup-check.sh [DATABASE_URL]     (defaults to DATABASE_URL from .env)
set -euo pipefail
cd "$(dirname "$0")/.."

if [[ -z "${DATABASE_URL:-}" && -f .env ]]; then
  DATABASE_URL="$(grep -E '^DATABASE_URL=' .env | cut -d= -f2-)"
fi
source_url="${1:-${DATABASE_URL:?Set DATABASE_URL}}"
scratch="pa_restore_check_$$"
work="$(mktemp -d)"
export BACKUP_PASSPHRASE="${BACKUP_PASSPHRASE:-$(openssl rand -base64 32)}"

# The scratch database sits on the same server as the source.
scratch_url="$(printf '%s' "$source_url" | sed -E "s#^(postgres(ql)?://[^/]*/)[^?]*#\1$scratch#")"
cleanup() {
  dropdb --if-exists --maintenance-db="$source_url" "$scratch" 2>/dev/null || true
  rm -rf "$work"
}
trap cleanup EXIT

counts() {
  psql "$1" -Atq -c "
    select table_schema || '.' || table_name from information_schema.tables
    where table_type = 'BASE TABLE' and table_schema in ('public', 'drizzle')
    order by 1" |
    while read -r t; do echo "$t $(psql "$1" -Atqc "select count(*) from $t")"; done
}

backup="$(scripts/backup.sh "$source_url" "$work")"
echo "Backed up to $backup ($(du -h "$backup" | cut -f1), encrypted)."
if grep -q "CREATE TABLE" "$backup"; then
  echo "The backup file isn't encrypted!" >&2
  exit 1
fi

createdb --maintenance-db="$source_url" "$scratch"
scripts/restore.sh "$backup" "$scratch_url" --yes >/dev/null
counts "$source_url" >"$work/source.txt"
counts "$scratch_url" >"$work/restored.txt"
if diff -u "$work/source.txt" "$work/restored.txt"; then
  echo "Restore check passed: $(wc -l <"$work/source.txt") tables, same rows in each."
else
  echo "Restore check FAILED: row counts differ (above)." >&2
  exit 1
fi

# A wrong passphrase must not restore.
if BACKUP_PASSPHRASE=wrong scripts/restore.sh "$backup" "$scratch_url" --yes >/dev/null 2>&1; then
  echo "A wrong passphrase restored the backup!" >&2
  exit 1
fi
echo "A wrong passphrase is refused."
