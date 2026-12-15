#!/usr/bin/env bash
# KConnect application server provisioning & hardening script (S5.1 / T5.1.1)
# Target OS: Ubuntu 24.04 LTS (run as root once on a fresh server).
# Reference: docs/14-deployment.md §3
set -euo pipefail

DEPLOY_USER="${DEPLOY_USER:-kconnect}"
APP_ROOT="${APP_ROOT:-/opt/kconnect}"
UPLOAD_DIR="${UPLOAD_DIR:-/var/lib/kconnect/uploads}"
LOG_DIR="${LOG_DIR:-/var/log/kconnect}"
NODE_MAJOR="${NODE_MAJOR:-22}"
SSH_ALLOW_CIDR="${SSH_ALLOW_CIDR:-}"

if [[ "${EUID}" -ne 0 ]]; then
  echo "ERROR: Run as root." >&2
  exit 1
fi

echo "[1/7] Updating packages and installing base dependencies..."
export DEBIAN_FRONTEND=noninteractive
apt-get update -y
apt-get install -y --no-install-recommends \
  ca-certificates curl gnupg ufw fail2ban nginx certbot python3-certbot-nginx \
  rsync jq tar openssl unattended-upgrades

echo "[2/7] Creating non-root deploy user (${DEPLOY_USER})..."
if ! id -u "${DEPLOY_USER}" >/dev/null 2>&1; then
  useradd --create-home --shell /bin/bash "${DEPLOY_USER}"
fi
mkdir -p "/home/${DEPLOY_USER}/.ssh"
chmod 700 "/home/${DEPLOY_USER}/.ssh"
chown -R "${DEPLOY_USER}:${DEPLOY_USER}" "/home/${DEPLOY_USER}/.ssh"

echo "[3/7] Hardening SSH (key-only authentication, no root password login)..."
cat >/etc/ssh/sshd_config.d/99-kconnect-hardening.conf <<'EOF'
PermitRootLogin prohibit-password
PasswordAuthentication no
KbdInteractiveAuthentication no
PubkeyAuthentication yes
X11Forwarding no
MaxAuthTries 4
EOF
sshd -t && systemctl reload ssh || systemctl reload sshd

echo "[4/7] Configuring UFW firewall (22, 80, 443 only)..."
ufw default deny incoming
ufw default allow outgoing
if [[ -n "${SSH_ALLOW_CIDR}" ]]; then
  ufw allow from "${SSH_ALLOW_CIDR}" to any port 22 proto tcp
else
  ufw limit 22/tcp
fi
ufw allow 80/tcp
ufw allow 443/tcp
ufw --force enable
systemctl enable --now fail2ban

echo "[5/7] Installing Node.js ${NODE_MAJOR}.x LTS and PM2..."
if ! command -v node >/dev/null 2>&1 || [[ "$(node -v | cut -d. -f1 | tr -d v)" -lt "${NODE_MAJOR}" ]]; then
  curl -fsSL "https://deb.nodesource.com/setup_${NODE_MAJOR}.x" | bash -
  apt-get install -y nodejs
fi
npm install -g pm2@latest

echo "[6/7] Creating application, upload, and log directories..."
mkdir -p "${APP_ROOT}/releases" "${APP_ROOT}/shared" "${UPLOAD_DIR}" "${LOG_DIR}"
chown -R "${DEPLOY_USER}:${DEPLOY_USER}" "${APP_ROOT}" "${UPLOAD_DIR}" "${LOG_DIR}"
chmod 750 "${APP_ROOT}" "${APP_ROOT}/shared" "${UPLOAD_DIR}" "${LOG_DIR}"

echo "[7/7] Configuring PM2 systemd boot hook and nginx..."
env PATH="$PATH:/usr/bin" pm2 startup systemd -u "${DEPLOY_USER}" --hp "/home/${DEPLOY_USER}" || true
systemctl enable --now nginx

echo "Provisioning complete. Next steps:"
echo "  1. Copy SSH public key to /home/${DEPLOY_USER}/.ssh/authorized_keys"
echo "  2. Install ops/nginx/kconnect.conf -> /etc/nginx/sites-available/kconnect.conf and run certbot"
echo "  3. Populate ${APP_ROOT}/shared/api.env and ${APP_ROOT}/shared/dashboard.env (chmod 600)"
