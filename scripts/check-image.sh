#!/usr/bin/env bash
# Starts an image the way docker-compose.yml does and checks what must hold on any host.
# Usage: scripts/check-image.sh IMAGE VERSION
set -euo pipefail
cd "$(dirname "$0")/.."
folder="$(mktemp -d)"
export DUEWRIGHT_IMAGE="$1" DUEWRIGHT_VERSION="$2" DUEWRIGHT_DATA="$folder/data" DUEWRIGHT_PUBLISHED_PORT="${PORT:-18080}"
export COMPOSE_PROJECT_NAME=duewright-check
url="http://127.0.0.1:$DUEWRIGHT_PUBLISHED_PORT"
compose() { docker compose -f docker-compose.yml "$@"; }
finish() { compose logs --no-color | tail -20; compose down -v > /dev/null 2>&1; sudo rm -rf "$folder" 2> /dev/null || rm -rf "$folder"; }
trap finish EXIT
wait_ready() { for _ in $(seq 30); do curl -fs "$url/healthz" > /dev/null && return; sleep 1; done; echo 'It did not start'; exit 1; }

mkdir "$DUEWRIGHT_DATA"
sudo chown 1000:1000 "$DUEWRIGHT_DATA" 2> /dev/null || chown 1000:1000 "$DUEWRIGHT_DATA"
compose up -d --quiet-pull
wait_ready
echo "Health: $(curl -fs "$url/healthz")"
test "$(docker exec duewright id -u)" = 1000 && echo 'Runs as user 1000, not root'
docker port duewright | grep -q '^8080/tcp -> 127.0.0.1:' && test "$(docker port duewright | wc -l)" = 1 && echo 'Published on 127.0.0.1 only'
test -z "$(docker exec duewright sh -c 'ls /app/src /app/data /app/.env 2>/dev/null')" && echo 'No source, data or .env in the image'
curl -fs -X POST "$url/api/setup" -H 'content-type: application/json' -H 'x-duewright: 1' -d '{"name":"Alex","password":"an invented password"}' > /dev/null
compose up -d --force-recreate > /dev/null 2>&1
wait_ready
test "$(curl -fs "$url/api/status")" = '{"needsSetup":false}' && echo 'Data survives a new container'
docker exec duewright node dist/server/server/reset-password.js Alex | grep -q '^New password for Alex: ' && echo 'A forgotten password can be reset'
docker exec duewright sh -c 'ls /data/backups/*.db' > /dev/null && echo 'A checked backup exists'
curl -fs "$url/" | grep -q '<title>Duewright' && echo 'Serves the app'
