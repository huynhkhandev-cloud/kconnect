#!/usr/bin/env bash
# Encrypted logical MongoDB backup with retention <= 35 days (S5.3 / T5.3.1)
# Reference: docs/14-deployment.md §6 & docs/11-security.md §8
set -euo pipefail

: "${MONGODB_URI:?MONGODB_URI is required}"
: "${MONGODB_DB_NAME:?MONGODB_DB_NAME is required}"
: "${BACKUP_ENCRYPTION_PASSPHRASE:?BACKUP_ENCRYPTION_PASSPHRASE is required}"

BACKUP_DIR="${BACKUP_DIR:-/var/backups/kconnect/mongodb}"
RETENTION_DAYS="${RETENTION_DAYS:-35}"
STAMP="$(date -u +%Y%m%dT%H%M%SZ)"
OUT_FILE="${BACKUP_DIR}/${MONGODB_DB_NAME}-${STAMP}.archive.gz.enc"

mkdir -p "${BACKUP_DIR}"
chmod 700 "${BACKUP_DIR}"

notify_failure() {
  local exit_code=$?
  if [[ -n "${ALERT_WEBHOOK_URL:-}" ]]; then
    curl -fsS -X POST "${ALERT_WEBHOOK_URL}" \
      -H "Content-Type: application/json" \
      -d "{\"event\":\"backup.mongodb.failed\",\"db\":\"${MONGODB_DB_NAME}\",\"exit_code\":${exit_code}}" \
      >/dev/null 2>&1 || true
  fi
  exit "${exit_code}"
}
trap notify_failure ERR

echo "[backup-mongodb] Dumping ${MONGODB_DB_NAME} -> ${OUT_FILE}..."
mongodump --uri="${MONGODB_URI}" --db="${MONGODB_DB_NAME}" --archive --gzip \
  | openssl enc -aes-256-cbc -salt -pbkdf2 -iter 200000 -pass env:BACKUP_ENCRYPTION_PASSPHRASE \
    -out "${OUT_FILE}"

chmod 600 "${OUT_FILE}"
if command -v sha256sum >/dev/null; then
  sha256sum "${OUT_FILE}" > "${OUT_FILE}.sha256"
else
  shasum -a 256 "${OUT_FILE}" > "${OUT_FILE}.sha256"
fi

if [[ -n "${BACKUP_OFFSITE_CMD:-}" ]]; then
  echo "[backup-mongodb] Shipping encrypted archive off-site..."
  eval "${BACKUP_OFFSITE_CMD} \"${OUT_FILE}\" \"${OUT_FILE}.sha256\""
fi

echo "[backup-mongodb] Pruning backups older than ${RETENTION_DAYS} days..."
find "${BACKUP_DIR}" -type f -name "*.archive.gz.enc*" -mtime +"${RETENTION_DAYS}" -delete

echo "[backup-mongodb] Completed: ${OUT_FILE}"
