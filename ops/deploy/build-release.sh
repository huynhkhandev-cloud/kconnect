#!/usr/bin/env bash
# Builds a self-contained production release tarball including packages/shared (S5.1 / T5.1.2).
set -euo pipefail

VERSION="${1:-$(git rev-parse --short HEAD)}"
OUT_DIR="${OUT_DIR:-./release-artifacts}"
STAGE_DIR="$(mktemp -d)"
trap 'rm -rf "${STAGE_DIR}"' EXIT

echo "[build-release] Building shared, API, dashboard, and widget for version ${VERSION}..."
npm run build -w packages/shared
npm run build -w apps/api
npm run build -w apps/dashboard
npm run build -w apps/widget

REL_DIR="${STAGE_DIR}/kconnect-${VERSION}"
mkdir -p \
  "${REL_DIR}/packages/shared" \
  "${REL_DIR}/apps/api" \
  "${REL_DIR}/apps/dashboard" \
  "${REL_DIR}/apps/widget" \
  "${REL_DIR}/ops"

# Root manifest + lockfile so `npm ci --omit=dev` works on a clean host
cp package.json package-lock.json "${REL_DIR}/"
cp packages/shared/package.json "${REL_DIR}/packages/shared/"
cp -R packages/shared/dist "${REL_DIR}/packages/shared/dist"

cp apps/api/package.json apps/api/migrate-mongo-config.cjs "${REL_DIR}/apps/api/"
cp -R apps/api/dist "${REL_DIR}/apps/api/dist"
cp -R apps/api/migrations "${REL_DIR}/apps/api/migrations"
cp -R apps/api/scripts "${REL_DIR}/apps/api/scripts"

cp apps/dashboard/package.json apps/dashboard/next.config.ts "${REL_DIR}/apps/dashboard/"
cp -R apps/dashboard/.next "${REL_DIR}/apps/dashboard/.next"
if [[ -d apps/dashboard/public ]]; then
  cp -R apps/dashboard/public "${REL_DIR}/apps/dashboard/public"
fi

cp apps/widget/package.json "${REL_DIR}/apps/widget/"
cp -R apps/widget/dist "${REL_DIR}/apps/widget/dist"
cp -R ops/pm2 "${REL_DIR}/ops/pm2"

printf '%s\n' "${VERSION}" > "${REL_DIR}/RELEASE_VERSION"

mkdir -p "${OUT_DIR}"
TARBALL="${OUT_DIR}/kconnect-${VERSION}.tar.gz"
tar -czf "${TARBALL}" -C "${STAGE_DIR}" "kconnect-${VERSION}"
(cd "${OUT_DIR}" && shasum -a 256 "kconnect-${VERSION}.tar.gz" > "kconnect-${VERSION}.tar.gz.sha256")

echo "[build-release] Created ${TARBALL}"
