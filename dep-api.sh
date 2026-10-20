#!/bin/bash
set -e

APP_DIR="/webku/appsku/esantri/backend-api"
cd "$APP_DIR" || exit 1

echo "=== 1. Build Aplikasi di Direktori Temporary ==="
# Build tanpa mengganggu container yang sedang hidup
podman run --rm -v "$APP_DIR":/app:Z -w /app docker.io/library/node:22-alpine \
    sh -c "npm install -g npm@12.0.1 && npm install && npx prisma generate && npm run build"

echo "=== 2. Buat Image Podman Lokal ==="
# Mengemas hasil build ke image lokal
cat <<EOF | podman build -t localhost/esantri-api:latest -f - "$APP_DIR"
FROM docker.io/library/node:22-alpine
WORKDIR /app
COPY package*.json ./
COPY dist ./dist
COPY node_modules ./node_modules
COPY prisma ./prisma
EXPOSE 8080
EOF

echo "=== 3. Jalankan Database Migration ==="
# Sinkronisasi schema DB sebelum swap container
podman run --rm --network global_net \
    --env-file ~/.secrets/esantri.secret \
    localhost/esantri-api:latest npx prisma db push

echo "=== 4. Rolling Restart: Instance 1 ==="
systemctl --user restart esantri-api@1.service

# Tunggu hingga instance 1 benar-benar healthy
echo "Menunggu esantri-api-1 sehat..."
until [ "$(podman inspect --format '{{.State.Health.Status}}' esantri-api-1 2>/dev/null)" == "healthy" ]; do
    sleep 2
done
echo "esantri-api-1 siap melayani traffic."

echo "=== 5. Rolling Restart: Instance 2 ==="
systemctl --user restart esantri-api@2.service

echo "Menunggu esantri-api-2 sehat..."
until [ "$(podman inspect --format '{{.State.Health.Status}}' esantri-api-2 2>/dev/null)" == "healthy" ]; do
    sleep 2
done
echo "esantri-api-2 siap melayani traffic."

echo "=== Deployment Selesai Tanpa Downtime! ==="