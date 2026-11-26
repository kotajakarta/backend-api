#!/bin/bash
# Script untuk deploy Backend API menggunakan Podman Quadlet (Anti Stale Version)
set -euo pipefail

APP_DIR="/webku/appsku/esantri/backend-api"
cd "$APP_DIR" || exit 1

echo "=== 1. Sinkronisasi Kode Terbaru dari Git ==="
CURRENT_BRANCH="$(git branch --show-current 2>/dev/null || echo "main")"
git fetch origin "$CURRENT_BRANCH"
git reset --hard "origin/$CURRENT_BRANCH"
echo "Deploying commit: $(git log -1 --oneline)"

echo "=== 2. Hentikan Service Lama Secara Bersih ==="
# Stop lewat systemd agar tidak auto-restart di tengah proses build
systemctl --user stop esantri-api.service 2>/dev/null || true
systemctl --user stop esantri-api@1.service esantri-api@2.service 2>/dev/null || true
podman-compose down 2>/dev/null || true
podman rm -f esantri-api esantri-api-1 esantri-api-2 santri-api daimi-api 2>/dev/null || true

echo "=== 3. Clean Build Aplikasi ==="
# Bersihkan dist/ lama agar tidak ada artefak kompilasi kadaluarsa
rm -rf "$APP_DIR/dist"
podman run --rm -v "$APP_DIR":/app:Z -w /app docker.io/library/node:22-alpine \
  sh -c "npm install -g npm@12.0.1 && npm install && npx prisma generate && npm run build"

echo "=== 4. Setup Quadlet Container ==="
mkdir -p ~/.config/containers/systemd
# Hapus unit template lama (@.container) jika tersisa agar tidak bentrok dengan single unit
rm -f ~/.config/containers/systemd/esantri-api@.container
cp esantri-api.container ~/.config/containers/systemd/

echo "=== 5. Reload & Start Systemd ==="
systemctl --user daemon-reload
systemctl --user start esantri-api.service

echo "Menunggu container esantri-api siap..."
for i in $(seq 1 20); do
  if podman ps --filter "name=^esantri-api$" --filter "status=running" --format '{{.Names}}' | grep -q "^esantri-api$"; then
    break
  fi
  sleep 1
done

echo "=== 6. Prisma DB Push ==="
podman exec esantri-api npx prisma db push

echo "=== Deployment Backend Selesai! ==="
echo "Commit aktif : $(git log -1 --oneline)"
systemctl --user status esantri-api.service --no-pager
