"""Controlled CLI for the initial Open Platform mirror build.

Run this inside the CRM gateway container before switching production traffic.
It prints only record counts; credentials and provider responses are never
printed.
"""
from __future__ import annotations

import argparse
import json
import sys

from open_platform import CrmMirror, OpenPlatformClient, OpenPlatformError


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--bootstrap", action="store_true", help="Import configured history through today")
    parser.add_argument("--end-date", help="Optional Beijing end date for a controlled bootstrap")
    parser.add_argument("--incremental", action="store_true", help="Refresh records changed since the last successful sync")
    args = parser.parse_args()
    if args.bootstrap == args.incremental:
        parser.error("choose exactly one of --bootstrap or --incremental")
    mirror = CrmMirror(OpenPlatformClient())
    totals = mirror.bootstrap(args.end_date) if args.bootstrap else mirror.sync_incremental()
    print(json.dumps({"status": "ok", "objects": totals}, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    try:
        raise SystemExit(main())
    except OpenPlatformError as error:
        print(json.dumps({"status": "failed", "code": error.status, "reason": error.detail}, ensure_ascii=False), file=sys.stderr)
        raise SystemExit(1)
