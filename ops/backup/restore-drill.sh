#!/usr/bin/env bash
# Quarterly MongoDB restore drill into a scratch database (S5.3 / T5.3.3)
# Verifies decryption, mongorestore, collection counts, and cleans up scratch DB.
set -euo pipefail

BACKUP_FILE="${1:?Usage: restore-drill.sh <encrypted-archive.gz.enc>}"
: "${MONGODB_URI:?MONGODB_URI is required}"
: "${SOURCE_DB_NAME:?SOURCE_DB_NAME is required}"
: "${BACKUP_ENCRYPTION_PASSPHRASE:?BACKUP_ENCRYPTION_PASSPHRASE is required}"

if [[ ! "$SOURCE_DB_NAME" =~ ^[[:alnum:]_-]+$ ]]; then
  echo "[restore-drill] Invalid source database name" >&2
  exit 1
fi

START_TS="$(date +%s)"
export SCRATCH_DB="kconnect_restore_drill_$(openssl rand -hex 12)"

if [[ -f "${BACKUP_FILE}.sha256" ]]; then
  echo "[restore-drill] Verifying SHA-256 checksum..."
  read -r expected_hash _ < "${BACKUP_FILE}.sha256"
  actual_hash="$(openssl dgst -sha256 -r < "$BACKUP_FILE")"
  if [[ "${actual_hash%% *}" != "$expected_hash" ]]; then
    echo "[restore-drill] Archive checksum mismatch" >&2
    exit 1
  fi
fi

cleanup() {
  echo "[restore-drill] Dropping scratch database ${SCRATCH_DB}..."
  mongosh "$MONGODB_URI" --norc --quiet --eval '
    const scratch = db.getSiblingDB(process.env.SCRATCH_DB);
    if (!scratch.dropDatabase().ok) throw new Error("Scratch database cleanup failed");
  '
}
trap cleanup EXIT

echo "[restore-drill] Decrypting and restoring ${BACKUP_FILE} into ${SCRATCH_DB}..."
openssl enc -d -aes-256-cbc -pbkdf2 -iter 200000 -pass env:BACKUP_ENCRYPTION_PASSPHRASE -in "$BACKUP_FILE" \
  | mongorestore --uri="$MONGODB_URI" --stopOnError \
      --nsInclude="${SOURCE_DB_NAME}.*" \
      --nsFrom="${SOURCE_DB_NAME}.*" \
      --nsTo="${SCRATCH_DB}.*" \
      --archive --gzip

echo "[restore-drill] Verifying collections and sample references..."
mongosh "$MONGODB_URI" --norc --quiet --eval '
  const restored = db.getSiblingDB(process.env.SCRATCH_DB);
  const available = new Set(restored.getCollectionNames());
  const collections = [
    "users", "channels", "contacts", "tickets", "ticket_messages",
    "invoices", "payments", "payment_transactions"
  ];
  for (const name of collections) {
    if (!available.has(name)) throw new Error("Missing collection: " + name);
    print(name + ": " + restored.getCollection(name).countDocuments());
  }

  const messages = restored.ticket_messages.find({}, {ticket_id: 1}).sort({_id: -1}).limit(10);
  for (const message of messages) {
    if (!restored.tickets.findOne({_id: message.ticket_id}, {_id: 1})) {
      throw new Error("Restored message has no ticket");
    }
  }

  const payments = restored.payments.find({}, {
    workspace_id: 1, invoice_id: 1, transaction_id: 1
  }).sort({_id: -1}).limit(100);
  for (const payment of payments) {
    const invoice = restored.invoices.findOne({
      _id: payment.invoice_id, workspace_id: payment.workspace_id
    }, {_id: 1});
    if (!invoice) throw new Error("Restored payment has no matching workspace invoice");
    if (payment.transaction_id && !restored.payment_transactions.findOne({
      _id: payment.transaction_id, workspace_id: payment.workspace_id, invoice_id: payment.invoice_id
    }, {_id: 1})) {
      throw new Error("Restored payment has no matching bank transaction");
    }
  }
'

DURATION=$(( $(date +%s) - START_TS ))
if (( DURATION >= 900 )); then
  echo "[restore-drill] Restore exceeded the 15-minute RTO" >&2
  exit 1
fi
trap - EXIT
cleanup
echo "[restore-drill] SUCCESS — restored and verified in ${DURATION}s."
