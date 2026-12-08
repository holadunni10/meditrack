#!/usr/bin/env bash
set -euo pipefail

# MediTrack Encrypted PostgreSQL Restore Script
# Usage: BACKUP_PASSPHRASE="strong-secret" ./restore.sh /path/to/meditrack_TIMESTAMP.sql.gz.enc

ARCHIVE_ENC="${1:-}"
if [[ -z "$ARCHIVE_ENC" || ! -f "$ARCHIVE_ENC" ]]; then
  echo "Usage: BACKUP_PASSPHRASE=... $0 <encrypted-backup-file>" >&2
  exit 1
fi

if [[ -z "${BACKUP_PASSPHRASE:-}" ]]; then
  echo "ERROR: BACKUP_PASSPHRASE environment variable must be set." >&2
  exit 1
fi

CHECKSUM_FILE="${ARCHIVE_ENC}.sha256"
if [[ -f "$CHECKSUM_FILE" ]]; then
  echo "[MediTrack Restore] Verifying SHA-256 integrity..."
  sha256sum -c "$CHECKSUM_FILE"
fi

echo "[MediTrack Restore] Decrypting and restoring database..."
openssl enc -d -aes-256-cbc -pbkdf2 -iter 100000 -pass env:BACKUP_PASSPHRASE -in "$ARCHIVE_ENC" | gunzip | docker exec -i meditrack-postgres psql -U meditrack_app -d meditrack

echo "[MediTrack Restore] Database restoration complete."
