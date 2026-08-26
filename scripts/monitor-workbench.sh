#!/bin/sh
set -eu

PROJECT_DIR=${PROJECT_DIR:-/opt/zhenyan-workbench}
STATUS_FILE=${MONITOR_STATUS_FILE:-$PROJECT_DIR/backups/monitor-latest.json}
cd "$PROJECT_DIR"

API=UNHEALTHY
WEB=UNHEALTHY
DATABASE=UNHEALTHY
CRM=UNHEALTHY
curl -fsS --max-time 5 http://127.0.0.1/api/health >/dev/null && API=HEALTHY || true
curl -fsS --max-time 5 http://127.0.0.1/ >/dev/null && WEB=HEALTHY || true
docker compose exec -T postgres pg_isready -U workbench >/dev/null 2>&1 && DATABASE=HEALTHY || true
docker compose exec -T crm-gateway python -c "import urllib.request; urllib.request.urlopen('http://127.0.0.1:8000/health', timeout=5)" >/dev/null 2>&1 && CRM=HEALTHY || true

OVERALL=HEALTHY
if [ "$API" != HEALTHY ] || [ "$WEB" != HEALTHY ] || [ "$DATABASE" != HEALTHY ] || [ "$CRM" != HEALTHY ]; then OVERALL=UNHEALTHY; fi
mkdir -p "$(dirname "$STATUS_FILE")"
printf '{"status":"%s","checkedAt":"%s","services":{"api":"%s","web":"%s","database":"%s","crm":"%s"}}\n' "$OVERALL" "$(date -Iseconds)" "$API" "$WEB" "$DATABASE" "$CRM" > "$STATUS_FILE.tmp"
mv "$STATUS_FILE.tmp" "$STATUS_FILE"
chmod 600 "$STATUS_FILE"
if [ "$OVERALL" != HEALTHY ]; then logger -p daemon.err -t zhenye-workbench "service check failed api=$API web=$WEB database=$DATABASE crm=$CRM"; exit 1; fi
