#!/usr/bin/env bash
# Restore an encrypted backup made by scripts/backup.sh.
#
#   BACKUP_PASSPHRASE=... scripts/restore.sh BACKUP_FILE TARGET_DATABASE_URL --yes
#
# Replaces the target database's contents with the backup's, in one transaction: either all
# of it is restored or nothing changes. The target database must already exist (createdb).
# --yes is required because everything in the target is overwritten.
set -euo pipefail

file="${1:-}"
target="${2:-}"
if [[ -z "$file" || -z "$target" ]]; then
  echo "Usage: BACKUP_PASSPHRASE=... scripts/restore.sh BACKUP_FILE TARGET_DATABASE_URL --yes" >&2
  exit 2
fi
if [[ "${3:-}" != "--yes" ]]; then
  echo "This overwrites everything in $target. Run again with --yes to go ahead." >&2
  exit 2
fi
if [[ -z "${BACKUP_PASSPHRASE:-}" ]]; then
  echo "Set BACKUP_PASSPHRASE to the passphrase the backup was made with." >&2
  exit 2
fi

gpg --batch --quiet --pinentry-mode loopback --decrypt --passphrase-fd 3 "$file" \
  3< <(printf '%s' "$BACKUP_PASSPHRASE") |
  pg_restore --clean --if-exists --no-owner --no-privileges --single-transaction \
    --exit-on-error --dbname "$target"

echo "Restored $file into the target database."
