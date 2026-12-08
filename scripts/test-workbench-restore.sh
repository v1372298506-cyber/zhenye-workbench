#!/bin/sh
set -eu
cd "$(dirname "$0")/.."

tmp=$(mktemp -d)
trap 'rm -f "$tmp/dump" "$tmp/corrupt.dump" "$tmp/incomplete.dump" "$tmp/evidence.tar.gz" "$tmp/sample.png"; rmdir "$tmp"' EXIT
image=${WORKBENCH_RESTORE_IMAGE:-postgres:16-alpine}
docker pull "$image"
fixture() {
  docker run --rm --pull=never --network none --user postgres --entrypoint sh "$image" -ceu '
    work=$(mktemp -d)
    export PGHOST="$work"
    initdb -D "$work/data" -U fixture --auth=trust >/dev/null
    pg_ctl -D "$work/data" -o "-c listen_addresses= -k $work" -l "$work/postgres.log" -w start >/dev/null
    trap "pg_ctl -D \"$work/data\" -m immediate stop >/dev/null 2>&1 || true" EXIT
    psql -X -U fixture -d postgres -v ON_ERROR_STOP=1 -q -c "$1" >/dev/null
    pg_dump -U fixture -Fc postgres
  ' sh "$1"
}

fixture "CREATE TABLE \"Member\"(id int); CREATE TABLE \"Team\"(id int);
CREATE TABLE \"DailyReport\"(id int); CREATE TABLE \"Task\"(id int);
CREATE TABLE \"EvidenceFile\"(\"storedName\" text, \"sizeBytes\" int);
INSERT INTO \"Member\" VALUES (1);
INSERT INTO \"EvidenceFile\" VALUES ('sample.png', 4);" > "$tmp/dump"
fixture 'CREATE TABLE "Member"(id int);' > "$tmp/incomplete.dump"
printf '%s\n' invalid > "$tmp/corrupt.dump"
printf '%s' 'test' > "$tmp/sample.png"
COPYFILE_DISABLE=1 tar -czf "$tmp/evidence.tar.gz" -C "$tmp" sample.png

scripts/verify-workbench-restore.sh "$tmp/dump" "$tmp/evidence.tar.gz"
for rejected in "$tmp/corrupt.dump" "$tmp/incomplete.dump"; do
  if scripts/verify-workbench-restore.sh "$rejected"; then
    printf '%s\n' '不完整的备份被误判为可恢复' >&2
    exit 1
  fi
done
