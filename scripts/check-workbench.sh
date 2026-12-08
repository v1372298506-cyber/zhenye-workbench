#!/bin/sh
set -eu

cd "$(dirname "$0")/.."

npm test
npm run build
python3 -B -m unittest discover -s services/crm-gateway
for test in scripts/*.test.py; do
  python3 -B "$test"
done
node --test scripts/*.test.mjs
