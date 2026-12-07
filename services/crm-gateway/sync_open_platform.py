"""Controlled CLI for the initial Open Platform mirror build.

Run this inside the CRM gateway container. The priority bootstrap first loads
the operating window. Customer attribution, then compact historical ledgers,
resume independently and never require full raw event history on disk.
It prints only record counts; credentials and provider responses are never
printed.
"""
from __future__ import annotations

import argparse
import json
import sys

from legacy_mirror import CrmMirror
from open_platform import OpenPlatformClient, OpenPlatformError
from direct_query import direct_queries_enabled


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--bootstrap", action="store_true", help="Sync the recent operating window through today")
    parser.add_argument("--customer-index", action="store_true", help="Resume the minimal customer-to-channel index")
    parser.add_argument("--history", action="store_true", help="Advance one compact historical dispatch/deal ledger window")
    parser.add_argument("--end-date", help="Optional Beijing end date for a controlled bootstrap")
    parser.add_argument("--incremental", action="store_true", help="Refresh records changed since the last successful sync")
    args = parser.parse_args()
    if sum(bool(value) for value in (args.bootstrap, args.customer_index, args.history, args.incremental)) != 1:
        parser.error("choose exactly one of --bootstrap, --customer-index, --history or --incremental")
    if direct_queries_enabled():
        raise OpenPlatformError(503, "OPEN_PLATFORM_QUERY_REQUIRED")
    mirror = CrmMirror(OpenPlatformClient())
    if args.bootstrap:
        totals = mirror.bootstrap(args.end_date)
    elif args.customer_index:
        totals = mirror.sync_customer_index(args.end_date)
    elif args.history:
        totals = mirror.sync_history(args.end_date)
    else:
        totals = mirror.sync_incremental()
    print(json.dumps({"status": "ok", "objects": totals}, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    try:
        raise SystemExit(main())
    except OpenPlatformError as error:
        print(json.dumps({"status": "failed", "code": error.status, "reason": error.detail}, ensure_ascii=False), file=sys.stderr)
        raise SystemExit(1)
