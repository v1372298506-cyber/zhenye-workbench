#!/usr/bin/env bash
# Read a fixed workbench container and print only an aggregate report.
set -euo pipefail
cd "$(dirname "$0")/.."

if [[ ! ${1:-} =~ ^[1-9][0-9]*(m|h)$ ]] || [[ $# != 1 ]]; then
  printf '%s\n' '用法: scripts/workbench-query-report.sh 60m' >&2
  exit 2
fi
# Raw Docker output flows through the allowlist and is never written to disk.
docker logs --timestamps --since "$1" zhenyan-workbench-api-1 2>&1 \
  | python3 -B scripts/audit-query-performance-logs.py \
  | node scripts/query-performance-report.mjs -
