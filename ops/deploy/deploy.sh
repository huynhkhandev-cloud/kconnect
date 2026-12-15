#!/usr/bin/env bash
# Zero-downtime release deploy script with DB migration, symlink switch, /ready smoke check,
# automatic rollback on failure, and retention of last 3 releases (S5.1 / T5.1.3).
set -euo pipefail

TARBALL="${1:?Usage: deploy.sh <path-to-kconnect-version.tar.gz>}"
APP_ROOT="${APP_ROOT:-/opt/kconnect}"
API_READY_URL="${API_READY_URL:-http://127.0.0.1:4000/api/v1/ready}"
KEEP_RELEASES="${KEEP_RELEASES:-3}"

TIMESTAMP="$(date -u +%Y%m%d%H%M%S)"
RELEASE_DIR="${APP_ROOT}/releases/${TIMESTAMP}"
CURRENT_LINK="${APP_ROOT}/current"
PREVIOUS_TARGET=""
if [[ -L "${CURRENT_LINK}" ]]; then
  PREVIOUS_TARGET="$(readlink -f "${CURRENT_LINK}")"
fi

echo "[deploy] Unpacking ${TARBALL} into ${RELEASE_DIR}..."
mkdir -p "${RELEASE_DIR}"
tar -xzf "${TARBALL}" --strip-components=1 -C "${RELEASE_DIR}"

echo "[deploy] Installing production dependencies (npm ci --omit=dev)..."
(cd "${RELEASE_DIR}" && npm ci --omit=dev --ignore-scripts)

echo "[deploy] Running database migrations..."
if [[ -f "${APP_ROOT}/shared/api.env" ]]; then
  set -a
  # shellcheck disable=SC1091
  source "${APP_ROOT}/shared/api.env"
  set +a
fi
(cd "${RELEASE_DIR}" && npm run db:migrate -w apps/api)

echo "[deploy] Switching current symlink -> ${RELEASE_DIR}..."
ln -sfn "${RELEASE_DIR}" "${CURRENT_LINK}"

echo "[deploy] Reloading PM2 processes..."
pm2 startOrReload "${CURRENT_LINK}/ops/pm2/ecosystem.config.cjs" --update-env
pm2 save

echo "[deploy] Smoke testing ${API_READY_URL}..."
READY_OK=0
for _ in $(seq 1 20); do
  if curl -fsS --max-time 3 "${API_READY_URL}" >/dev/null 2>&1; then
    READY_OK=1
    break
  fi
  sleep 1
done

if [[ "${READY_OK}" -ne 1 ]]; then
  echo "[deploy] ERROR: Readiness check failed! Rolling back..." >&2
  if [[ -n "${PREVIOUS_TARGET}" && -d "${PREVIOUS_TARGET}" ]]; then
    ln -sfn "${PREVIOUS_TARGET}" "${CURRENT_LINK}"
    pm2 startOrReload "${CURRENT_LINK}/ops/pm2/ecosystem.config.cjs" --update-env
    pm2 save
  fi
  exit 1
fi

echo "[deploy] Pruning old releases (keeping last ${KEEP_RELEASES})..."
# shellcheck disable=SC2012
ls -1dt "${APP_ROOT}/releases"/* | tail -n +"$((KEEP_RELEASES + 1))" | xargs -r rm -rf

echo "[deploy] Release ${TIMESTAMP} live and healthy."
