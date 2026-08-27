#!/bin/sh
set -eu

PROJECT_DIR=${PROJECT_DIR:-/opt/zhenyan-workbench}
STATUS_FILE=${MONITOR_STATUS_FILE:-$PROJECT_DIR/backups/monitor-latest.json}
cd "$PROJECT_DIR"

API=UNHEALTHY
WEB=UNHEALTHY
DATABASE=UNHEALTHY
CRM=UNHEALTHY
SNAPSHOT=HEALTHY
curl -fsS --max-time 5 http://127.0.0.1/api/health >/dev/null && API=HEALTHY || true
curl -fsS --max-time 5 http://127.0.0.1/ >/dev/null && WEB=HEALTHY || true
docker compose exec -T postgres pg_isready -U workbench >/dev/null 2>&1 && DATABASE=HEALTHY || true
docker compose exec -T crm-gateway python -c "import urllib.request; urllib.request.urlopen('http://127.0.0.1:8000/health', timeout=5)" >/dev/null 2>&1 && CRM=HEALTHY || true

TODAY=$(TZ=Asia/Shanghai date +%F)
SNAPSHOT_STATUS_FILE=$PROJECT_DIR/backups/effectiveness-snapshot-latest.json
LAST_SNAPSHOT=$(jq -r '.date // empty' "$SNAPSHOT_STATUS_FILE" 2>/dev/null || true)
if [ "$LAST_SNAPSHOT" != "$TODAY" ]; then
  INTERNAL_TOKEN=$(docker compose exec -T api printenv SESSION_SECRET 2>/dev/null || true)
  SNAPSHOT_RESPONSE=$(printf 'header = "x-internal-token: %s"\n' "$INTERNAL_TOKEN" | curl -fsS --max-time 180 --config - -X POST http://127.0.0.1/api/internal/effectiveness-snapshot 2>/dev/null || true)
  if [ -n "$SNAPSHOT_RESPONSE" ] && [ "$(printf '%s' "$SNAPSHOT_RESPONSE" | jq -r '.snapshotSaved // false' 2>/dev/null)" = true ]; then
    printf '{"status":"HEALTHY","date":"%s","checkedAt":"%s"}\n' "$TODAY" "$(date -Iseconds)" > "$SNAPSHOT_STATUS_FILE.tmp"
    mv "$SNAPSHOT_STATUS_FILE.tmp" "$SNAPSHOT_STATUS_FILE"
    chmod 600 "$SNAPSHOT_STATUS_FILE"
  else
    SNAPSHOT=UNHEALTHY
  fi
fi

OVERALL=HEALTHY
if [ "$API" != HEALTHY ] || [ "$WEB" != HEALTHY ] || [ "$DATABASE" != HEALTHY ] || [ "$CRM" != HEALTHY ] || [ "$SNAPSHOT" != HEALTHY ]; then OVERALL=UNHEALTHY; fi
mkdir -p "$(dirname "$STATUS_FILE")"
printf '{"status":"%s","checkedAt":"%s","services":{"api":"%s","web":"%s","database":"%s","crm":"%s","effectivenessSnapshot":"%s"}}\n' "$OVERALL" "$(date -Iseconds)" "$API" "$WEB" "$DATABASE" "$CRM" "$SNAPSHOT" > "$STATUS_FILE.tmp"
mv "$STATUS_FILE.tmp" "$STATUS_FILE"
chmod 600 "$STATUS_FILE"
if [ "$OVERALL" != HEALTHY ]; then logger -p daemon.err -t zhenye-workbench "service check failed api=$API web=$WEB database=$DATABASE crm=$CRM snapshot=$SNAPSHOT"; exit 1; fi
