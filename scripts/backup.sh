#!/usr/bin/env bash
# Encrypted database backup (Stage 17; scheduled nightly in Stage 18).
#
#   BACKUP_PASSPHRASE=... scripts/backup.sh [DATABASE_URL] [OUT_DIR]
#
# Writes OUT_DIR/pa-<UTC time>.dump.gpg: a pg_dump (custom format) encrypted with GnuPG,
# AES-256, from the passphrase. Nothing unencrypted touches the disk. Keep the passphrase
# somewhere safe and apart from the backups: without it they can't be restored.
set -euo pipefail

db_url="${1:-${DATABASE_URL:-}}"
out_dir="${2:-backups}"
if [[ -z "$db_url" ]]; then
  echo "Give a database URL (or set DATABASE_URL)." >&2
  exit 2
fi
if [[ -z "${BACKUP_PASSPHRASE:-}" ]]; then
  echo "Set BACKUP_PASSPHRASE (a long random phrase; e.g. openssl rand -base64 32)." >&2
  exit 2
fi

umask 077
mkdir -p "$out_dir"
out="$out_dir/pa-$(date -u +%Y%m%dT%H%M%SZ).dump.gpg"
partial="$out.partial"
trap 'rm -f "$partial"' EXIT

# The passphrase goes in on a file descriptor, never on the command line (ps would show it).
pg_dump --format=custom --no-owner --no-privileges "$db_url" |
  gpg --batch --yes --quiet --pinentry-mode loopback --symmetric --cipher-algo AES256 \
    --passphrase-fd 3 --output "$partial" 3< <(printf '%s' "$BACKUP_PASSPHRASE")

mv "$partial" "$out"
trap - EXIT
echo "$out"
