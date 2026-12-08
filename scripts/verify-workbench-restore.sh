#!/bin/sh
# Restore a dump in a disposable PostgreSQL instance with no network.
set -eu

if [ "$#" -ne 1 ] || [ ! -f "$1" ] || [ ! -r "$1" ]; then
  printf '%s\n' '用法: scripts/verify-workbench-restore.sh /安全目录/workbench.dump' >&2
  exit 2
fi
image=${WORKBENCH_RESTORE_IMAGE:-postgres:16-alpine}
if ! docker run --rm -i --pull=never --network none --user postgres --entrypoint sh "$image" -ceu '
  work=$(mktemp -d)
  export PGHOST="$work"
  initdb -D "$work/data" -U verifier --auth=trust >/dev/null
  pg_ctl -D "$work/data" -o "-c listen_addresses= -k $work" -l "$work/postgres.log" -w start >/dev/null
  trap "pg_ctl -D \"$work/data\" -m immediate stop >/dev/null 2>&1 || true" EXIT
  createdb -U verifier workbench_restore
  pg_restore -U verifier -d workbench_restore --exit-on-error --single-transaction --no-owner --no-privileges
  psql -X -U verifier -d workbench_restore -v ON_ERROR_STOP=1 -qAt -c '"'"'
    SELECT 1 FROM public."Member" LIMIT 1;
    SELECT 1 FROM public."Team" LIMIT 1;
    SELECT 1 FROM public."DailyReport" LIMIT 1;
    SELECT 1 FROM public."Task" LIMIT 1;
  '"'"'
' < "$1" >/dev/null 2>&1; then
  printf '{"status":"FAILED","checkedAt":"%s","check":"postgres-restore"}\n' "$(date -u '+%Y-%m-%dT%H:%M:%SZ')"
  exit 1
fi
printf '{"status":"SUCCESS","checkedAt":"%s","check":"postgres-restore","tablesChecked":4}\n' "$(date -u '+%Y-%m-%dT%H:%M:%SZ')"
