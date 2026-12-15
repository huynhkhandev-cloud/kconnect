#!/usr/bin/env bash
# Encrypted nightly uploads backup for UPLOAD_DIR (S5.3 / T5.3.2)
# Uses restic when RESTIC_REPOSITORY is configured, otherwise encrypted tar+openssl.
set -euo pipefail

UPLOAD_DIR="${UPLOAD_DIR:-/var/lib/kconnect/uploads}"
BACKUP_DIR="${BACKUP_DIR:-/var/backups/kconnect/uploads}"
RETENTION_DAYS="${RETENTION_DAYS:-35}"
STAMP="$(date -u +%Y%m%dT%H%M%SZ)"

if [[ ! -d "${UPLOAD_DIR}" ]]; then
  echo "[backup-uploads] ERROR: UPLOAD_DIR does not exist: ${UPLOAD_DIR}" >&2
  exit 1
fi

if [[ -n "${RESTIC_REPOSITORY:-}" ]] && command -v restic >/dev/null 2>&1; then
  echo "[backup-uploads] Backing up ${UPLOAD_DIR} with restic..."
  restic backup "${UPLOAD_DIR}" --tag kconnect-uploads
  restic forget --keep-daily 30 --keep-weekly 5 --prune
  echo "[backup-uploads] Restic backup complete."
  exit 0
fi

: "${BACKUP_ENCRYPTION_PASSPHRASE:?BACKUP_ENCRYPTION_PASSPHRASE is required when restic is not used}"
mkdir -p "${BACKUP_DIR}"
chmod 700 "${BACKUP_DIR}"
OUT_FILE="${BACKUP_DIR}/uploads-${STAMP}.tar.gz.enc"

echo "[backup-uploads] Archiving and encrypting ${UPLOAD_DIR} -> ${OUT_FILE}..."
tar -C "${UPLOAD_DIR}" -czf - . \
  | openssl enc -aes-256-cbc -salt -pbkdf2 -iter 200000 -pass env:BACKUP_ENCRYPTION_PASSPHRASE \
    -out "${OUT_FILE}"

chmod 600 "${OUT_FILE}"
shasum -a 256 "${OUT_FILE}" > "${OUT_FILE}.sha256"
find "${BACKUP_DIR}" -type f -name "uploads-*.tar.gz.enc*" -mtime +"${RETENTION_DAYS}" -delete

echo "[backup-uploads] Completed: ${OUT_FILE}"
