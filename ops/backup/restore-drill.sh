#!/usr/bin/env bash
# Quarterly MongoDB restore drill into a scratch database (S5.3 / T5.3.3)
# Verifies decryption, mongorestore, collection counts, and cleans up scratch DB.
set -euo pipefail

BACKUP_FILE="${1:?Usage: restore-drill.sh <encrypted-archive.gz.enc>}"
: "${MONGODB_URI:?MONGODB_URI is required}"
: "${SOURCE_DB_NAME:?SOURCE_DB_NAME is required}"
: "${BACKUP_ENCRYPTION_PASSPHRASE:?BACKUP_ENCRYPTION_PASSPHRASE is required}"

SCRATCH_DB="kconnect_restore_drill_$(date -u +%Y%m%d%H%M%S)"
START_TS="$(date +%s)"

cleanup() {
  echo "[restore-drill] Dropping scratch database ${SCRATCH_DB}..."
  mongosh "${MONGODB_URI}/${SCRATCH_DB}" --quiet --eval "db.dropDatabase()" >/dev/null 2>&1 || true
}
trap cleanup EXIT

if [[ -f "${BACKUP_FILE}.sha256" ]]; then
  echo "[restore-drill] Verifying SHA-256 checksum..."
  shasum -a 256 -c "${BACKUP_FILE}.sha256"
fi

echo "[restore-drill] Decrypting and restoring ${BACKUP_FILE} into ${SCRATCH_DB}..."
openssl enc -d -aes-256-cbc -pbkdf2 -iter 200000 -pass env:BACKUP_ENCRYPTION_PASSPHRASE -in "${BACKUP_FILE}" \
  | mongorestore --uri="${MONGODB_URI}" \
      --nsFrom="${SOURCE_DB_NAME}.*" \
      --nsTo="${SCRATCH_DB}.*" \
      --archive --gzip --drop

echo "[restore-drill] Verifying restored collection counts..."
mongosh "${MONGODB_URI}/${SCRATCH_DB}" --quiet --eval '
  const cols = ["users", "channels", "contacts", "tickets", "ticket_messages"];
  for (const c of cols) {
    print(c + ": " + db.getCollection(c).countDocuments());
  }
'

END_TS="$(date +%s)"
echo "[restore-drill] SUCCESS — Restore drill completed in $((END_TS - START_TS))s (scratch DB will now be dropped)."
