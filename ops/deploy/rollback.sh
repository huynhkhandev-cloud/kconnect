#!/usr/bin/env bash
# Instant symlink rollback to the previous release (S5.1 / T5.1.3).
set -euo pipefail

APP_ROOT="${APP_ROOT:-/opt/kconnect}"
CURRENT_LINK="${APP_ROOT}/current"
API_READY_URL="${API_READY_URL:-http://127.0.0.1:4000/api/v1/ready}"
TARGET_RELEASE="${1:-}"

if [[ -z "${TARGET_RELEASE}" ]]; then
  CURRENT_TARGET="$(readlink -f "${CURRENT_LINK}" 2>/dev/null || true)"
  # Pick most recent release directory that is not current
  # shellcheck disable=SC2012
  TARGET_RELEASE="$(ls -1dt "${APP_ROOT}/releases"/* | grep -vxF "${CURRENT_TARGET}" | head -n 1 || true)"
fi

if [[ -z "${TARGET_RELEASE}" || ! -d "${TARGET_RELEASE}" ]]; then
  echo "[rollback] ERROR: No previous release found under ${APP_ROOT}/releases" >&2
  exit 1
fi

echo "[rollback] Switching symlink -> ${TARGET_RELEASE}..."
ln -sfn "${TARGET_RELEASE}" "${CURRENT_LINK}"
pm2 startOrReload "${CURRENT_LINK}/ops/pm2/ecosystem.config.cjs" --update-env
pm2 save

echo "[rollback] Verifying ${API_READY_URL}..."
for _ in $(seq 1 15); do
  if curl -fsS --max-time 3 "${API_READY_URL}" >/dev/null 2>&1; then
    echo "[rollback] Rollback to ${TARGET_RELEASE} verified healthy."
    exit 0
  fi
  sleep 1
done

echo "[rollback] ERROR: Readiness check failed after rollback!" >&2
exit 1
