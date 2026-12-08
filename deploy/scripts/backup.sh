#!/usr/bin/env bash
set -euo pipefail

# MediTrack Encrypted PostgreSQL Backup Script
# Usage: BACKUP_PASSPHRASE="strong-secret" ./backup.sh [output_dir]

BACKUP_DIR="${1:-/var/lib/meditrack/backups}"
TIMESTAMP="$(date -u +%Y%m%dT%H%M%SZ)"
RAW_SQL="${BACKUP_DIR}/meditrack_${TIMESTAMP}.sql"
ARCHIVE_ENC="${BACKUP_DIR}/meditrack_${TIMESTAMP}.sql.gz.enc"
CHECKSUM_FILE="${ARCHIVE_ENC}.sha256"

if [[ -z "${BACKUP_PASSPHRASE:-}" ]]; then
  echo "ERROR: BACKUP_PASSPHRASE environment variable must be set." >&2
  exit 1
fi

mkdir -p "$BACKUP_DIR"

echo "[MediTrack Backup] Dumping PostgreSQL database..."
docker exec meditrack-postgres pg_dump -U meditrack_app -d meditrack --clean --if-exists > "$RAW_SQL"

echo "[MediTrack Backup] Compressing and encrypting with AES-256-CBC (PBKDF2)..."
gzip -c "$RAW_SQL" | openssl enc -aes-256-cbc -pbkdf2 -iter 100000 -salt -pass env:BACKUP_PASSPHRASE -out "$ARCHIVE_ENC"
rm -f "$RAW_SQL"

sha256sum "$ARCHIVE_ENC" > "$CHECKSUM_FILE"
chmod 600 "$ARCHIVE_ENC" "$CHECKSUM_FILE"

echo "[MediTrack Backup] Completed: ${ARCHIVE_ENC}"
