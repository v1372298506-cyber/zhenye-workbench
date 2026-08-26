#!/bin/sh
set -eu

PROJECT_DIR=${PROJECT_DIR:-/opt/zhenyan-workbench}
BACKUP_ROOT=${BACKUP_ROOT:-$PROJECT_DIR/backups}
STAMP=$(date +%Y%m%d-%H%M%S)
TARGET=$BACKUP_ROOT/$STAMP
STATUS=$BACKUP_ROOT/latest.json

mkdir -p "$TARGET"
chmod 700 "$BACKUP_ROOT" "$TARGET"

fail() {
  printf '{"status":"FAILED","checkedAt":"%s","message":"backup failed"}\n' "$(date -Iseconds)" > "$STATUS.tmp"
  mv "$STATUS.tmp" "$STATUS"
}
trap fail INT TERM HUP EXIT

cd "$PROJECT_DIR"
docker compose exec -T postgres pg_dump -U workbench -d workbench -Fc > "$TARGET/workbench.dump"
docker compose exec -T api sh -c 'test -f /app/data/workbench.json && cat /app/data/workbench.json' > "$TARGET/workbench.json"
cp docker-compose.yml "$TARGET/docker-compose.yml"
if [ -f .env ]; then cp .env "$TARGET/environment.env"; fi
chmod 600 "$TARGET"/*

pg_restore --list "$TARGET/workbench.dump" >/dev/null 2>&1 || docker compose exec -T postgres pg_restore --list < "$TARGET/workbench.dump" >/dev/null
SIZE=$(du -sk "$TARGET" | awk '{print $1 * 1024}')
printf '{"status":"SUCCESS","checkedAt":"%s","backup":"%s","sizeBytes":%s,"retentionDays":14}\n' "$(date -Iseconds)" "$TARGET" "$SIZE" > "$STATUS.tmp"
mv "$STATUS.tmp" "$STATUS"
chmod 600 "$STATUS"
find "$BACKUP_ROOT" -mindepth 1 -maxdepth 1 -type d -name '20??????-??????' -mtime +14 -exec rm -rf -- {} \;
trap - INT TERM HUP EXIT
