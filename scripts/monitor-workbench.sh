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
  # Failed/incomplete snapshots stay unhealthy; bound background retries so a
  # single unavailable member does not rerun every team every five minutes.
  SNAPSHOT=UNHEALTHY
  SNAPSHOT_ATTEMPT_FILE=$PROJECT_DIR/backups/effectiveness-snapshot-attempt.json
  mkdir -p "$(dirname "$SNAPSHOT_ATTEMPT_FILE")"
  NOW_EPOCH=$(date +%s)
  ATTEMPT_DATE=$(jq -r '.date // empty' "$SNAPSHOT_ATTEMPT_FILE" 2>/dev/null || true)
  ATTEMPT_EPOCH=$(jq -r '.epoch // empty' "$SNAPSHOT_ATTEMPT_FILE" 2>/dev/null || true)
  case "$ATTEMPT_EPOCH" in ''|*[!0-9]*|????????????*) ATTEMPT_EPOCH=0 ;; esac
  if [ "$ATTEMPT_DATE" != "$TODAY" ] || [ "$ATTEMPT_EPOCH" -gt "$NOW_EPOCH" ] || [ $((NOW_EPOCH - ATTEMPT_EPOCH)) -ge 1800 ]; then
    printf '{"date":"%s","epoch":%s}\n' "$TODAY" "$NOW_EPOCH" > "$SNAPSHOT_ATTEMPT_FILE.tmp"
    mv "$SNAPSHOT_ATTEMPT_FILE.tmp" "$SNAPSHOT_ATTEMPT_FILE"
    chmod 600 "$SNAPSHOT_ATTEMPT_FILE"
    INTERNAL_TOKEN=$(docker compose exec -T api printenv SESSION_SECRET 2>/dev/null || true)
    SNAPSHOT_RESPONSE=$(printf 'header = "x-internal-token: %s"\n' "$INTERNAL_TOKEN" | curl -fsS --max-time 180 --config - -X POST http://127.0.0.1/api/internal/effectiveness-snapshot 2>/dev/null || true)
    if [ -n "$SNAPSHOT_RESPONSE" ] && [ "$(printf '%s' "$SNAPSHOT_RESPONSE" | jq -r '.snapshotSaved // false' 2>/dev/null)" = true ]; then
      printf '{"status":"HEALTHY","date":"%s","checkedAt":"%s"}\n' "$TODAY" "$(date -Iseconds)" > "$SNAPSHOT_STATUS_FILE.tmp"
      mv "$SNAPSHOT_STATUS_FILE.tmp" "$SNAPSHOT_STATUS_FILE"
      chmod 600 "$SNAPSHOT_STATUS_FILE"
      SNAPSHOT=HEALTHY
    fi
  fi
fi

OVERALL=HEALTHY
if [ "$API" != HEALTHY ] || [ "$WEB" != HEALTHY ] || [ "$DATABASE" != HEALTHY ] || [ "$CRM" != HEALTHY ] || [ "$SNAPSHOT" != HEALTHY ]; then OVERALL=UNHEALTHY; fi
mkdir -p "$(dirname "$STATUS_FILE")"
printf '{"status":"%s","checkedAt":"%s","services":{"api":"%s","web":"%s","database":"%s","crm":"%s","effectivenessSnapshot":"%s"}}\n' "$OVERALL" "$(date -Iseconds)" "$API" "$WEB" "$DATABASE" "$CRM" "$SNAPSHOT" > "$STATUS_FILE.tmp"
mv "$STATUS_FILE.tmp" "$STATUS_FILE"
chmod 600 "$STATUS_FILE"
if [ "$OVERALL" != HEALTHY ]; then logger -p daemon.err -t zhenye-workbench "service check failed api=$API web=$WEB database=$DATABASE crm=$CRM snapshot=$SNAPSHOT"; exit 1; fi
