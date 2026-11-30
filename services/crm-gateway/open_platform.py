"""Signed v14 client plus disabled legacy-mirror implementation.

Active SearchQueries uses only this client's signing, throttling and transport;
it never instantiates CrmMirror or persists CRM records/results. Historical
mirror code remains for old-release recovery, not as a v14 data fallback.
Neither credentials nor raw provider responses are exposed to browsers.
Provider IDs stay decimal strings, preserving 64-bit identifiers exactly.
"""
from __future__ import annotations

import hashlib
import hmac
import json
import logging
import math
import os
import re
import sqlite3
import threading
import time
import uuid
from dataclasses import dataclass
from datetime import date, datetime, timedelta, timezone
from pathlib import Path
from typing import Any, Callable
from urllib.error import HTTPError, URLError
from urllib.request import Request, urlopen
from query_observation import record_source
from source_pacing import PacingStopped, SourcePacer


_timing_logger = logging.getLogger("uvicorn.error")
STATISTICS_PATHS = frozenset("/api/open/crm/v1/" + path for path in (
    "aggregates/performance", "aggregates/performance/batch", "aggregates/performance/search",
    "aggregates/performance-series", "analytics/people/search", "analytics/details", "aggregates/acquisition-funnel",
    "analytics/catalog", "analytics/query", "analytics/query/batch",
    "aggregates/channel-performance", "aggregates/channel-performance/series", "aggregates/channel-performance/search"))
INDEPENDENT_PACING_PATHS = STATISTICS_PATHS | frozenset(
    "/api/open/crm/v1/" + name + "/search" for name in (
        "customers", "dispatches", "deals", "employees", "departments", "channels",
        "projects", "project-types", "organizations", "channel-types", "organization-types",
        "deal-collaborators", "invitations")) | frozenset(
    "/api/open/crm/v1/" + name + "/tree" for name in (
        "departments", "project-types", "channel-types", "organization-types"))


class OpenPlatformError(RuntimeError):
    """A sanitized provider error.  It never includes headers or secrets."""

    def __init__(self, status: int, detail: str):
        super().__init__(detail)
        self.status = status
        self.detail = detail


def search_payload(filters: list[dict[str, Any]] | None = None, after: str = "0", limit: int = 200) -> dict[str, Any]:
    """Translate internal predicates to the v14 wire format, never legacy keys.

    Internal gateway/mirror contracts are not provider protocols. Keep their
    predicates local; v14 accepts only top-level business fields and paging.
    """
    def invalid():
        return OpenPlatformError(400, "OPEN_PLATFORM_QUERY_INVALID_SCOPE")

    if not isinstance(after, str) or not re.fullmatch(r"[0-9]+", after) or type(limit) is not int or not 1 <= limit <= 200:
        raise invalid()
    if filters is not None and not isinstance(filters, list):
        raise invalid()
    payload: dict[str, Any] = {"limit": limit, "after": after}
    reserved = {"limit", "after", "filters", "properties", "op", "value", "values", "high_value"}
    for condition in filters or []:
        if not isinstance(condition, dict):
            raise invalid()
        field, operator = condition.get("field"), condition.get("op")
        if not isinstance(field, str) or not re.fullmatch(r"[a-z][a-z0-9_]*", field) or field in reserved or field in payload:
            raise invalid()
        if operator == "in":
            value = condition.get("values")
            if not isinstance(value, list) or not 1 <= len(value) <= 500:
                raise invalid()
        elif operator == "between":
            if not field.endswith(("_time", "_date")):
                raise invalid()
            value = [condition.get("value"), condition.get("high_value")]
        elif operator == "eq":
            value = condition.get("value")
            if isinstance(value, list):
                raise invalid()
        else:
            # In particular, do not silently drop obsolete gte/lte cutoffs.
            raise invalid()
        if isinstance(value, list) and not 1 <= len(value) <= 500:
            raise invalid()
        values = value if isinstance(value, list) else [value]
        if field.endswith("_id") or field in {"create_by", "org_type"}:
            if any(type(item) not in {int, str} or not re.fullmatch(r"[0-9]+", str(item)) for item in values):
                raise invalid()
            values = [str(item) for item in values]
            value = values if isinstance(value, list) else values[0]
        elif field.endswith("_time") or field.endswith("_date"):
            if operator == 'in':
                raise invalid()
            pattern = r"\d{4}-\d{2}-\d{2}" + (r" \d{2}:\d{2}:\d{2}" if field.endswith("_time") else "")
            if isinstance(value, list) and len(value) != 2:
                raise invalid()
            if any(not isinstance(item, str) or not re.fullmatch(pattern, item) for item in values):
                raise invalid()
            try:
                for item in values:
                    datetime.fromisoformat(item)
            except ValueError:
                raise invalid()
            if isinstance(value, list) and value[0] > value[1]:
                raise invalid()
        elif any(type(item) is not int for item in values):
            raise invalid()
        payload[field] = value
    return payload


_SAFE_SYNC_ERROR_CODES = frozenset(
    {
        "OPEN_PLATFORM_NOT_CONFIGURED",
        "OPEN_PLATFORM_UNREACHABLE",
        "OPEN_PLATFORM_INVALID_RESPONSE",
        "OPEN_PLATFORM_INVALID_RESULTS",
        "OPEN_PLATFORM_RATE_LIMITED",
        "OPEN_PLATFORM_DATA_UNAVAILABLE",
        "OPEN_PLATFORM_ACCESS_DENIED",
        "OPEN_PLATFORM_REQUEST_FAILED",
    }
)


def safe_sync_error_code(error: OpenPlatformError) -> str:
    """Return a durable diagnostic code without retaining provider content.

    Provider response bodies may contain operational details and must never be
    persisted.  The gateway consequently retains only an allow-listed internal
    code, or a coarse HTTP class/status when a new provider failure is seen.
    """
    if error.detail in _SAFE_SYNC_ERROR_CODES:
        return error.detail
    if 400 <= error.status <= 599:
        return f"OPEN_PLATFORM_HTTP_{error.status}"
    return "OPEN_PLATFORM_SYNC_FAILED"


class MirrorSyncing(OpenPlatformError):
    def __init__(self, detail: str = "CRM historical sync is still running"):
        super().__init__(503, detail)


@dataclass(frozen=True)
class OpenPlatformSettings:
    base_url: str
    app_key: str
    app_secret: str
    user_agent: str
    bootstrap_start: str
    request_interval_seconds: float = 1.1
    retry_max_attempts: int = 6
    retry_base_seconds: float = 8.0
    priority_days: int = 30
    history_step_days: int = 7
    # Historical ledgers can intentionally start earlier than the customer
    # index bootstrap.  Keeping this optional preserves existing deployments
    # while allowing a controlled, resumable backfill when the business asks
    # for a longer historical dispatch-value baseline.
    history_start: str | None = None
    # Optional provider-owned aggregate that uses exactly the same calculation
    # as the CRM OA channel overview.  It remains opt-in until the provider
    # supplies the endpoint and grants the corresponding permission.
    oa_summary_path: str | None = None
    oa_summary_cache_seconds: int = 300
    request_timeout_seconds: float = 25
    request_deadline_seconds: float | None = None
    # Explicitly enabled only by verified direct SearchQueries. Legacy and
    # unknown integrations keep their original application-wide spacing.
    per_path_pacing: bool = False

    @classmethod
    def from_env(cls) -> "OpenPlatformSettings":
        base_url = os.environ.get("OPEN_PLATFORM_BASE_URL", "https://api.taoxiplan.com").rstrip("/")
        app_key = os.environ.get("OPEN_PLATFORM_APP_KEY", "").strip()
        app_secret = os.environ.get("OPEN_PLATFORM_APP_SECRET", "").strip()
        bootstrap_start = os.environ.get("OPEN_PLATFORM_BOOTSTRAP_START", "2024-01-01").strip()
        if not app_key or not app_secret:
            raise OpenPlatformError(503, "OPEN_PLATFORM_NOT_CONFIGURED")
        return cls(
            base_url=base_url,
            app_key=app_key,
            app_secret=app_secret,
            user_agent=os.environ.get("OPEN_PLATFORM_USER_AGENT", "Zhenye-Workbench-CRM/1.0").strip()
            or "Zhenye-Workbench-CRM/1.0",
            bootstrap_start=bootstrap_start,
            # Stay below the documented 60 requests/minute shared-app limit
            # while still letting the one-time customer index finish promptly.
            request_interval_seconds=max(1.0, float(os.environ.get("OPEN_PLATFORM_REQUEST_INTERVAL_SECONDS", "1.1"))),
            retry_max_attempts=max(0, int(os.environ.get("OPEN_PLATFORM_RETRY_MAX_ATTEMPTS", "6"))),
            retry_base_seconds=max(1.0, float(os.environ.get("OPEN_PLATFORM_RETRY_BASE_SECONDS", "8"))),
            priority_days=max(7, min(90, int(os.environ.get("OPEN_PLATFORM_PRIORITY_DAYS", "30")))),
            history_step_days=max(1, min(30, int(os.environ.get("OPEN_PLATFORM_HISTORY_STEP_DAYS", "7")))),
            history_start=os.environ.get("OPEN_PLATFORM_HISTORY_START", "").strip() or bootstrap_start,
            oa_summary_path=os.environ.get("OPEN_PLATFORM_OA_SUMMARY_PATH", "").strip() or None,
            oa_summary_cache_seconds=max(30, min(900, int(os.environ.get("OPEN_PLATFORM_OA_SUMMARY_CACHE_SECONDS", "300")))),
        )


def canonical_query(raw_query: str) -> str:
    """Apply the provider's byte-order, stable query canonicalization exactly."""
    if not raw_query:
        return ""
    parts = [part for part in raw_query.split("&") if part]
    indexed = list(enumerate(parts))
    indexed.sort(key=lambda entry: (entry[1].split("=", 1)[0].encode("utf-8"), entry[0]))
    return "&".join(part for _, part in indexed)


def canonical_request(method: str, path: str, raw_query: str, body: bytes, timestamp: str, nonce: str) -> str:
    return "\n".join(
        [
            method.upper(),
            path,
            canonical_query(raw_query),
            hashlib.sha256(body).hexdigest(),
            timestamp,
            nonce,
        ]
    )


class OpenPlatformClient:
    """Small signed HTTP client.  The exact bytes signed are the bytes sent."""

    def __init__(
        self,
        settings: OpenPlatformSettings | None = None,
        transport: Callable[[Request, float], tuple[int, bytes, str] | tuple[int, bytes, str, dict]] | None = None,
    ):
        self.settings = settings or OpenPlatformSettings.from_env()
        self.transport = transport or self._urlopen
        self._last_request_at = 0.0
        self._rate_limited_until = 0.0
        self._statistics_limited_until = 0.0
        self._rate_lock = threading.Lock()
        self._rate_condition = threading.Condition(self._rate_lock)
        self._source_pacer = SourcePacer(
            self.settings.request_interval_seconds, condition=self._rate_condition,
            clock=lambda: time.monotonic(),
            cooldowns=lambda: (self._rate_limited_until, self._statistics_limited_until))
        self.last_server_time: str | None = None

    @staticmethod
    def _urlopen(request: Request, timeout: float) -> tuple[int, bytes, str, dict]:
        try:
            with urlopen(request, timeout=timeout) as response:
                return response.status, response.read(), response.headers.get("Content-Type", ""), {key: response.headers.get(key) for key in ('retry-after', 'x-ratelimit-dimension', 'x-ratelimit-limit', 'x-ratelimit-remaining', 'x-ratelimit-reset')}
        except HTTPError as error:
            return error.code, error.read(), error.headers.get("Content-Type", ""), {key: error.headers.get(key) for key in ('retry-after', 'x-ratelimit-dimension', 'x-ratelimit-limit', 'x-ratelimit-remaining', 'x-ratelimit-reset')}
        except URLError as error:
            raise OpenPlatformError(503, "OPEN_PLATFORM_UNREACHABLE") from error

    def _throttle(self, deadline: float | None = None, statistics: bool = False, path: str = "") -> None:
        from query_lifecycle import check_cancelled,current_work
        check_cancelled()
        if self.settings.per_path_pacing:
            try:
                self._last_request_at = self._source_pacer.acquire(
                    path, independent=path in INDEPENDENT_PACING_PATHS,
                    statistics=statistics, deadline=deadline,cancel_check=check_cancelled if current_work.get() is not None else None)
                return
            except PacingStopped as error:
                if str(error) == "GLOBAL_COOLDOWN":
                    raise OpenPlatformError(429, "OPEN_PLATFORM_RATE_LIMITED") from None
                if str(error) == "STATISTICS_COOLDOWN":
                    raise OpenPlatformError(429, "OPEN_PLATFORM_QUERY_STATS_BUSY") from None
                raise OpenPlatformError(503, "OPEN_PLATFORM_QUERY_BUSY") from None
        # Serialise paging and stay below the provider's shared application
        # limit. Parallel page reads would also trip the IP burst limit.
        if deadline is None:
            acquired = self._rate_lock.acquire()
        else:
            acquired = self._rate_lock.acquire(timeout=max(0, deadline - time.monotonic()))
        if not acquired:
            raise OpenPlatformError(503, "OPEN_PLATFORM_QUERY_BUSY")
        try:
            if time.monotonic() < self._rate_limited_until:
                raise OpenPlatformError(429,'OPEN_PLATFORM_RATE_LIMITED')
            if statistics and time.monotonic() < self._statistics_limited_until:
                raise OpenPlatformError(429, 'OPEN_PLATFORM_QUERY_STATS_BUSY')
            remaining = self.settings.request_interval_seconds - (time.monotonic() - self._last_request_at)
            if deadline is not None and remaining > deadline - time.monotonic():
                raise OpenPlatformError(503, "OPEN_PLATFORM_QUERY_BUSY")
            if remaining > 0:
                time.sleep(remaining)
            self._last_request_at = time.monotonic()
        finally:
            self._rate_lock.release()

    def request(self, method: str, path: str, payload: dict[str, Any] | None = None, raw_query: str = "", deadline: float | None = None) -> dict[str, Any]:
        if not path.startswith("/api/open/") or path.endswith("/"):
            raise ValueError("invalid open platform path")
        body = b"" if payload is None else json.dumps(payload, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
        last_error: OpenPlatformError | None = None
        statistics = path in STATISTICS_PATHS
        timeout_seconds = (14 if path.endswith("/analytics/query/batch") else 10) if statistics else self.settings.request_timeout_seconds
        request_budget = (14 if path.endswith("/analytics/query/batch") else 10) if statistics else self.settings.request_deadline_seconds
        own_deadline = time.monotonic() + request_budget if request_budget is not None else None
        if own_deadline is not None:
            deadline = min(deadline, own_deadline) if deadline is not None else own_deadline
        for attempt in range(self.settings.retry_max_attempts + 1):
            throttling = time.monotonic()
            try:
                self._throttle(deadline, statistics, path)
                from query_lifecycle import check_cancelled
                check_cancelled()
            except OpenPlatformError as error:
                record_source(path,(time.monotonic()-throttling)*1000,0,error.status,sent=False)
                raise
            throttle_ms = (time.monotonic()-throttling)*1000
            # Re-sign every retry: timestamp and nonce must always describe
            # the exact request sent, never a stale pre-backoff attempt.
            timestamp = str(int(time.time() * 1000))
            nonce = uuid.uuid4().hex[:24]
            signed = canonical_request(method, path, raw_query, body, timestamp, nonce)
            signature = hmac.new(self.settings.app_secret.encode("utf-8"), signed.encode("utf-8"), hashlib.sha256).hexdigest()
            headers = {
                "X-Open-App-Key": self.settings.app_key,
                "X-Open-Timestamp": timestamp,
                "X-Open-Nonce": nonce,
                "X-Open-Sign": signature,
                "X-Open-Version": "1",
                "User-Agent": self.settings.user_agent,
                "Accept": "application/json",
            }
            if payload is not None:
                headers["Content-Type"] = "application/json"
            request = Request(
                f"{self.settings.base_url}{path}" + (f"?{raw_query}" if raw_query else ""),
                data=body if method.upper() not in {"GET", "HEAD"} else None,
                method=method.upper(),
                headers=headers,
            )
            timeout = timeout_seconds if deadline is None else min(timeout_seconds, deadline - time.monotonic())
            if timeout <= 0:
                raise OpenPlatformError(503, "OPEN_PLATFORM_QUERY_BUSY")
            transporting = time.monotonic()
            status = None
            try:
                transport_result = self.transport(request, timeout)
                status, response_body, content_type = transport_result[:3]
                metadata = transport_result[3] if len(transport_result)>3 else {}
            except TimeoutError as error:
                raise OpenPlatformError(504, "OPEN_PLATFORM_QUERY_TIMEOUT") from error
            finally:
                record_source(path,throttle_ms,(time.monotonic()-transporting)*1000,status)
            if 200 <= status < 300:
                try:
                    parsed = json.loads(response_body.decode("utf-8"))
                except (ValueError, UnicodeDecodeError) as error:
                    raise OpenPlatformError(502, "OPEN_PLATFORM_INVALID_RESPONSE") from error
                if not isinstance(parsed, dict):
                    raise OpenPlatformError(502, "OPEN_PLATFORM_INVALID_RESPONSE")
                server_time = parsed.get("server_time") or parsed.get("serverTime")
                if server_time is not None:
                    self.last_server_time = str(server_time)
                return parsed

            # Provider responses must not be reflected into logs or UI.  Only
            # use stable internal codes and retry temporary overloads.
            detail = (
                "OPEN_PLATFORM_RATE_LIMITED"
                if status == 429
                else "OPEN_PLATFORM_DATA_UNAVAILABLE"
                if status == 503
                # A 403 can mean a missing object permission, an unapproved
                # source IP, or a missing data scope.  Never retain the
                # provider's response body (including required_permission);
                # the gateway status must remain a safe, stable diagnostic.
                else "OPEN_PLATFORM_ACCESS_DENIED"
                if status == 403
                else f"OPEN_PLATFORM_HTTP_{status}"
            )
            last_error = OpenPlatformError(status, detail)
            if status == 429:
                metadata = {str(key).lower(): value for key, value in metadata.items()}
                busy = statistics and metadata.get('x-ratelimit-dimension') == 'stats_admission'
                try:
                    if statistics and not busy and not any(metadata.get(key) for key in ('x-ratelimit-dimension', 'x-ratelimit-limit', 'x-ratelimit-remaining', 'x-ratelimit-reset')):
                        busy = json.loads(response_body).get('detail') == '统计查询繁忙（排队已满/等待超时）'
                except (ValueError, AttributeError, UnicodeDecodeError):
                    busy = False
                # Metadata only, not a CRM data cache. Do not block a request
                # thread through the provider's five-minute penalty window.
                try:
                    retry_after = float(metadata.get('retry-after'))
                    if not math.isfinite(retry_after) or retry_after < 0:
                        raise ValueError()
                except (ValueError,TypeError):
                    retry_after = 1.0 if busy else 300.0
                with self._rate_condition:
                    if busy:
                        self._statistics_limited_until = max(self._statistics_limited_until,time.monotonic()+retry_after)
                    else:
                        self._rate_limited_until = max(self._rate_limited_until,time.monotonic()+retry_after)
                    self._rate_condition.notify_all()
                if busy:
                    raise OpenPlatformError(429, 'OPEN_PLATFORM_QUERY_STATS_BUSY')
                if retry_after>0:
                    raise last_error
            if status not in {429, 502, 503} or attempt >= self.settings.retry_max_attempts:
                raise last_error
            time.sleep(min(300.0, self.settings.retry_base_seconds * (2**attempt)))
        raise last_error or OpenPlatformError(503, "OPEN_PLATFORM_REQUEST_FAILED")

    def ping(self) -> dict[str, Any]:
        return self.request("GET", "/api/open/ping")

    def oa_channel_summary(self, start_date: str, end_date: str, channel_ids: list[str]) -> dict[str, Any] | None:
        """Fetch the provider-owned OA channel overview when it is available.

        The Open Platform object APIs are intentionally still used for all
        drill-downs.  This small optional boundary is only for the four
        headline counters whose OA implementation may apply rules not exposed
        on the individual business objects.  A configured endpoint is
        authoritative: malformed responses fail closed instead of silently
        falling back to a different calculation.
        """
        path = self.settings.oa_summary_path
        if not path:
            return None
        response = self.request(
            "POST",
            path,
            {
                "start_date": start_date,
                "end_date": end_date,
                "channel_ids": channel_ids,
                "timezone": "Asia/Shanghai",
            },
        )
        payload = response.get("data", response)
        if not isinstance(payload, dict):
            raise OpenPlatformError(502, "OPEN_PLATFORM_INVALID_RESPONSE")
        required = ("total_customer_count", "valid_customer_count", "dispatch_customer_count", "deal_amount")
        if any(key not in payload for key in required):
            raise OpenPlatformError(502, "OPEN_PLATFORM_INVALID_RESPONSE")
        try:
            values = {key: float(payload[key]) for key in required}
        except (TypeError, ValueError) as error:
            raise OpenPlatformError(502, "OPEN_PLATFORM_INVALID_RESPONSE") from error
        if any(value < 0 for value in values.values()):
            raise OpenPlatformError(502, "OPEN_PLATFORM_INVALID_RESPONSE")
        return {
            "total_customers": int(values["total_customer_count"]),
            "valid_customers": int(values["valid_customer_count"]),
            "dispatch_customers": int(values["dispatch_customer_count"]),
            "deal_amount": round(values["deal_amount"], 2),
            "data_as_of": str(payload.get("data_as_of") or payload.get("dataAsOf") or "") or None,
        }

    def search_page(self, object_name: str, after: str = "0", filters: list[dict[str, Any]] | None = None, properties: list[str] | None = None) -> tuple[list[dict[str, Any]], str | None]:
        if object_name in {"dispatch-items", "deal-items"}:
            raise OpenPlatformError(503, "OPEN_PLATFORM_QUERY_RETIRED_ENDPOINT")
        payload = search_payload(filters, after)
        response = self.request("POST", f"/api/open/crm/v1/{object_name}/search", payload)
        rows = response.get("results")
        if not isinstance(rows, list):
            raise OpenPlatformError(502, "OPEN_PLATFORM_INVALID_RESULTS")
        next_after = str(((response.get("paging") or {}).get("next") or {}).get("after") or "") or None
        # properties remains a LOCAL projection for legacy callers, never a
        # provider parameter. The active adapter applies its own safe whitelist.
        selected = [{key: row[key] for key in properties if key in row} if properties else row for row in rows if isinstance(row, dict)]
        return selected, next_after

    def search(self, object_name: str, filters: list[dict[str, Any]] | None = None, properties: list[str] | None = None) -> list[dict[str, Any]]:
        after = "0"
        results: list[dict[str, Any]] = []
        while True:
            rows, next_after = self.search_page(object_name, after, filters, properties)
            results.extend(rows)
            if not next_after:
                return results
            after = next_after


OBJECTS: dict[str, tuple[str, str | None, str]] = {
    "customers": ("customer_id", "create_time", "customers"),
    "dispatches": ("dispatch_id", "create_time", "dispatches"),
    "dispatch_items": ("item_id", "create_time", "dispatch-items"),
    # The workbench counts current-period deals by record creation time, so
    # bootstrap on the same field rather than the business deal date.
    "deals": ("deal_id", "create_time", "deals"),
    # The provider accepts create_time for the 90-day deletion rescan, while
    # the returned event date is handled separately as deal_date below.
    "deal_items": ("item_id", "create_time", "deal-items"),
    "employees": ("crm_employee_id", None, "employees"),
    "departments": ("dept_id", None, "departments"),
    "channels": ("channel_id", None, "channels"),
    "projects": ("project_id", None, "projects"),
    "project_types": ("type_id", None, "project-types"),
    "organizations": ("org_id", None, "organizations"),
    # These two dictionaries were added by Open Platform v2.  They stay
    # gateway-only: channel classifications are never sent to browsers.
    "channel_types": ("type_id", None, "channel-types"),
    "organization_types": ("type_id", None, "organization-types"),
}
BUSINESS_OBJECTS = {"dispatches", "dispatch_items", "deals", "deal_items"}
READ_CACHE_SCHEMA_VERSION = "3"
# v3 returns the canonical label on every dispatch/deal item.  This does not
# require discarding a healthy cache: a one-time bounded re-read below fills
# data_name into its current operating window while legacy rows keep a safe
# dictionary fallback.
PROJECT_LABEL_BACKFILL_VERSION = "open-platform-v3-data-name"
LEDGER_DIMENSION_BACKFILL_VERSION = "v1"

# Local safe projection only: v14 does not accept properties on the wire.
# Active reads strip personal information before request-local retention.
OBJECT_PROPERTIES: dict[str, list[str]] = {
    "customers": ["customer_id", "channel_id", "create_time", "customer_type", "update_time", "del_flag", "first_dispatch_id", "first_dispatch_time"],
    "dispatches": ["dispatch_id", "customer_id", "create_time", "create_by", "org_id", "conversion_status", "update_time", "del_flag"],
    "dispatch_items": ["item_id", "dispatch_id", "customer_id", "org_id", "data_id", "data_name", "data_type", "create_time", "update_time", "del_flag"],
    "deals": ["deal_id", "customer_id", "dispatch_id", "org_id", "amount", "deal_status", "transaction_type", "deal_type", "deal_date", "create_time", "update_time", "del_flag"],
    "deal_items": ["item_id", "deal_id", "dispatch_id", "customer_id", "org_id", "data_id", "data_name", "data_type", "amount", "deal_date", "deal_status", "transaction_type", "update_time", "del_flag"],
    # Employee relationships are projected separately by the active adapter.
    "employees": [],
    # Kept for the disabled legacy mirror; active reads never scan departments.
    "departments": [],
    # Some dictionary times are filter-only, not response fields.
    "channels": ["channel_id", "channel_name", "channel_type_id", "customer_pool_id", "enable_flag", "del_flag"],
    "projects": ["project_id", "project_name", "type_id", "enable_flag", "del_flag"],
    "project_types": ["type_id", "type_name", "parent_id", "del_flag"],
    "organizations": ["org_id", "org_name", "short_name", "org_name_backup", "org_type", "cooperation_status", "enable_flag", "del_flag"],
    "channel_types": ["type_id", "type_name", "parent_id", "del_flag"],
    "organization_types": ["type_id", "type_name", "parent_id", "del_flag"],
}

BEIJING = timezone(timedelta(hours=8))


def beijing_now() -> datetime:
    return datetime.now(BEIJING)


def day_windows(start_text: str, end_text: str) -> list[tuple[str, str]]:
    start = date.fromisoformat(start_text[:10])
    end = date.fromisoformat(end_text[:10])
    windows: list[tuple[str, str]] = []
    while start <= end:
        high = min(end, start + timedelta(days=29))
        windows.append((start.isoformat(), high.isoformat()))
        start = high + timedelta(days=1)
    return windows


class CrmMirror:
    """Durable read cache used only inside the CRM gateway container.

    ``crm_record`` is the short-lived operating cache.  Long-term data is kept
    only as the minimal customer index and aggregate inputs; no customer
    contact fields are available from the Open Platform or stored here.
    """

    def __init__(self, client: OpenPlatformClient, path: str | Path | None = None):
        self.client = client
        self.path = Path(path or os.environ.get("OPEN_PLATFORM_MIRROR_PATH", "/app/data/open_platform.sqlite3"))
        self.path.parent.mkdir(parents=True, exist_ok=True)
        # Background object synchronization can last minutes. Keep its
        # serialization lock separate from the cache lock used by interactive
        # OA headline requests so a cache lookup never waits for a full sync.
        self._sync_lock = threading.RLock()
        self._oa_summary_lock = threading.RLock()
        # Provider-owned OA summaries are independent from the rolling object
        # mirror. Keep a short in-process cache and merge concurrent cold
        # reads for the same scope into one provider aggregate request.
        self._oa_summary_cache: dict[tuple[str, str, tuple[str, ...]], tuple[float, dict[str, Any]]] = {}
        self._oa_summary_inflight: dict[tuple[str, str, tuple[str, ...]], dict[str, Any]] = {}
        with self._connection() as connection:
            connection.executescript(
                """
                CREATE TABLE IF NOT EXISTS crm_record (
                  kind TEXT NOT NULL,
                  record_id TEXT NOT NULL,
                  payload TEXT NOT NULL,
                  provider_updated_at TEXT,
                  event_date TEXT,
                  mirrored_at TEXT NOT NULL,
                  PRIMARY KEY (kind, record_id)
                );
                CREATE TABLE IF NOT EXISTS crm_meta (
                  key TEXT PRIMARY KEY,
                  value TEXT NOT NULL
                );
                CREATE TABLE IF NOT EXISTS crm_customer_index (
                  customer_id TEXT PRIMARY KEY,
                  channel_id TEXT,
                  create_time TEXT,
                  customer_type TEXT,
                  del_flag INTEGER NOT NULL DEFAULT 0,
                  provider_updated_at TEXT,
                  indexed_at TEXT NOT NULL
                );
                CREATE INDEX IF NOT EXISTS crm_customer_index_channel ON crm_customer_index(channel_id);
                CREATE TABLE IF NOT EXISTS crm_dispatch_ledger (
                  dispatch_id TEXT PRIMARY KEY,
                  customer_id TEXT NOT NULL,
                  create_time TEXT NOT NULL,
                  org_id TEXT,
                  del_flag INTEGER NOT NULL DEFAULT 0,
                  customer_deleted INTEGER NOT NULL DEFAULT 0,
                  provider_updated_at TEXT,
                  indexed_at TEXT NOT NULL
                );
                CREATE INDEX IF NOT EXISTS crm_dispatch_ledger_created ON crm_dispatch_ledger(create_time);
                CREATE TABLE IF NOT EXISTS crm_deal_ledger (
                  deal_id TEXT PRIMARY KEY,
                  customer_id TEXT NOT NULL,
                  create_time TEXT NOT NULL,
                  dispatch_id TEXT,
                  org_id TEXT,
                  amount REAL NOT NULL,
                  is_valid INTEGER NOT NULL,
                  del_flag INTEGER NOT NULL DEFAULT 0,
                  customer_deleted INTEGER NOT NULL DEFAULT 0,
                  provider_updated_at TEXT,
                  indexed_at TEXT NOT NULL
                );
                CREATE INDEX IF NOT EXISTS crm_deal_ledger_created ON crm_deal_ledger(create_time);
                """
            )
            # Older installations created these compact tables before v2
            # deletion metadata existed.  Keep the migration idempotent.
            for table, columns_to_add in {
                "crm_record": {"event_date": "TEXT"},
                "crm_customer_index": {"del_flag": "INTEGER NOT NULL DEFAULT 0"},
                "crm_dispatch_ledger": {"org_id": "TEXT", "del_flag": "INTEGER NOT NULL DEFAULT 0", "customer_deleted": "INTEGER NOT NULL DEFAULT 0"},
                "crm_deal_ledger": {"dispatch_id": "TEXT", "org_id": "TEXT", "del_flag": "INTEGER NOT NULL DEFAULT 0", "customer_deleted": "INTEGER NOT NULL DEFAULT 0"},
            }.items():
                current_columns = {str(row[1]) for row in connection.execute(f"PRAGMA table_info({table})").fetchall()}
                for name, definition in columns_to_add.items():
                    if name not in current_columns:
                        connection.execute(f"ALTER TABLE {table} ADD COLUMN {name} {definition}")
            connection.execute("CREATE INDEX IF NOT EXISTS crm_record_kind_event_date ON crm_record(kind, event_date)")
            # Project analysis looks up item rows by their owning dispatch/deal.
            # Avoid decoding and scanning every recent item for each request.
            # Keep these non-partial: lookup queries bind ``kind`` as a
            # parameter, which prevents SQLite from proving a partial-index
            # predicate at prepare time.
            connection.execute("CREATE INDEX IF NOT EXISTS crm_record_dispatch_item_parent_v2 ON crm_record(kind, CASE WHEN json_valid(payload) THEN CAST(json_extract(payload, '$.dispatch_id') AS TEXT) END, event_date)")
            connection.execute("CREATE INDEX IF NOT EXISTS crm_record_deal_item_parent_v2 ON crm_record(kind, CASE WHEN json_valid(payload) THEN CAST(json_extract(payload, '$.deal_id') AS TEXT) END, event_date)")
            connection.execute("CREATE INDEX IF NOT EXISTS crm_customer_index_active_channel ON crm_customer_index(del_flag, channel_id)")
            connection.execute("CREATE INDEX IF NOT EXISTS crm_customer_index_active_channel_created ON crm_customer_index(del_flag, channel_id, create_time)")
            connection.execute("CREATE INDEX IF NOT EXISTS crm_dispatch_ledger_customer_created ON crm_dispatch_ledger(customer_id, create_time)")
            connection.execute("CREATE INDEX IF NOT EXISTS crm_deal_ledger_customer_created ON crm_deal_ledger(customer_id, create_time)")
            version_row = connection.execute("SELECT value FROM crm_meta WHERE key='read_cache_schema_version'").fetchone()
            if (str(version_row["value"]) if version_row else "") != READ_CACHE_SCHEMA_VERSION:
                # An older gateway may have a complete raw mirror but no event
                # dates or ledger/index coverage.  Do not use that old cache as
                # a source of truth: rebuild the recent window and only prune
                # it after the compact replacement layers are complete.
                connection.executemany(
                    "INSERT INTO crm_meta(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value",
                    [
                        ("read_cache_schema_version", READ_CACHE_SCHEMA_VERSION),
                        ("bootstrap_status", "REBUILD_REQUIRED"),
                        ("customer_index_status", "PENDING"),
                        ("history_status", "PENDING"),
                    ],
                )
                for key in ("history_next_date", "history_coverage_start", "history_coverage_end", "customer_index_coverage_start", "customer_index_coverage_end", "last_deletion_rescan_date", "last_dispatch_merge_rescan_date", "project_label_backfill_version"):
                    connection.execute("DELETE FROM crm_meta WHERE key=?", (key,))

    def _connection(self) -> sqlite3.Connection:
        connection = sqlite3.connect(self.path, timeout=30)
        connection.row_factory = sqlite3.Row
        return connection

    def meta(self, key: str) -> str | None:
        with self._connection() as connection:
            row = connection.execute("SELECT value FROM crm_meta WHERE key=?", (key,)).fetchone()
            return str(row["value"]) if row else None

    def set_meta(self, key: str, value: str) -> None:
        with self._connection() as connection:
            connection.execute(
                "INSERT INTO crm_meta(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value",
                (key, value),
            )

    def delete_meta(self, key: str) -> None:
        with self._connection() as connection:
            connection.execute("DELETE FROM crm_meta WHERE key=?", (key,))

    def _history_start(self) -> date:
        """Return the explicitly requested historical ledger start date."""
        return date.fromisoformat(self.client.settings.history_start or self.client.settings.bootstrap_start)

    def records(self, kind: str) -> list[dict[str, Any]]:
        if kind == "customers":
            return self.customer_index_records()
        with self._connection() as connection:
            if kind in BUSINESS_OBJECTS:
                cutoff = (beijing_now().date() - timedelta(days=self.client.settings.priority_days - 1)).isoformat()
                rows = connection.execute("SELECT payload FROM crm_record WHERE kind=? AND event_date>=?", (kind, cutoff)).fetchall()
            else:
                rows = connection.execute("SELECT payload FROM crm_record WHERE kind=?", (kind,)).fetchall()
        values = [json.loads(str(row["payload"])) for row in rows]
        # Deleted business records remain in the compact cache solely so an
        # upsert can be audited/reversed.  They are never business inputs.
        return [row for row in values if kind not in BUSINESS_OBJECTS or not self._deleted(row)]

    def records_in_range(self, kind: str, start_date: str, end_date: str) -> list[dict[str, Any]]:
        """Load only operating dispatch/deal records inside the selected period."""
        if kind not in {"dispatches", "deals"}:
            raise ValueError("unsupported range record kind")
        cutoff = (beijing_now().date() - timedelta(days=self.client.settings.priority_days - 1)).isoformat()
        start = max(start_date, cutoff)
        if start > end_date:
            return []
        with self._connection() as connection:
            rows = connection.execute(
                "SELECT payload FROM crm_record WHERE kind=? AND event_date BETWEEN ? AND ?",
                (kind, start, end_date),
            ).fetchall()
        values = [json.loads(str(row["payload"])) for row in rows]
        return [row for row in values if not self._deleted(row)]

    def records_in_range_for_channels(
        self, kind: str, start_date: str, end_date: str, channel_ids: set[str]
    ) -> list[dict[str, Any]]:
        """Load only in-range dispatch/deal payloads belonging to selected channels.

        Project analysis previously decoded every operating record in the date
        range and only then filtered customer channels in Python.  On a large
        CRM mirror, unrelated brands and teams dominated that work.  The
        compact ledgers and customer index already carry the fields needed to
        apply the same date, deletion, and channel scope before payloads are
        loaded.
        """
        if kind not in {"dispatches", "deals"}:
            raise ValueError("unsupported range record kind")
        if not channel_ids:
            return []
        cutoff = (beijing_now().date() - timedelta(days=self.client.settings.priority_days - 1)).isoformat()
        start = max(start_date, cutoff)
        if start > end_date:
            return []
        end_exclusive = (date.fromisoformat(end_date) + timedelta(days=1)).isoformat()
        channels = tuple(sorted({str(value) for value in channel_ids}))
        placeholders = ",".join("?" for _ in channels)
        ledger = "crm_dispatch_ledger" if kind == "dispatches" else "crm_deal_ledger"
        id_field = "dispatch_id" if kind == "dispatches" else "deal_id"
        with self._connection() as connection:
            rows = connection.execute(
                f"""
                SELECT record.payload
                FROM {ledger} AS event INDEXED BY {ledger}_created
                JOIN crm_customer_index AS customer
                  ON customer.customer_id=event.customer_id
                JOIN crm_record AS record
                  ON record.kind=? AND record.record_id=event.{id_field}
                WHERE event.create_time>=? AND event.create_time<?
                  AND event.del_flag=0 AND event.customer_deleted=0
                  AND customer.del_flag=0 AND customer.channel_id IN ({placeholders})
                """,
                (kind, start, end_exclusive, *channels),
            ).fetchall()
        values = [json.loads(str(row["payload"])) for row in rows]
        return [row for row in values if not self._deleted(row)]

    def records_by_parent_ids(self, kind: str, parent_ids: set[str]) -> list[dict[str, Any]]:
        """Load only dispatch/deal item records attached to the selected parents."""
        parent_field = {"dispatch_items": "dispatch_id", "deal_items": "deal_id"}.get(kind)
        if not parent_field:
            raise ValueError("unsupported parent record kind")
        ids = sorted({str(value) for value in parent_ids if str(value) not in {"", "None"}})
        if not ids:
            return []
        cutoff = (beijing_now().date() - timedelta(days=self.client.settings.priority_days - 1)).isoformat()
        results: list[dict[str, Any]] = []
        with self._connection() as connection:
            for offset in range(0, len(ids), 400):
                batch = ids[offset:offset + 400]
                placeholders = ",".join("?" for _ in batch)
                rows = connection.execute(
                    f"SELECT payload FROM crm_record WHERE kind=? AND event_date>=? AND CASE WHEN json_valid(payload) THEN CAST(json_extract(payload, '$.{parent_field}') AS TEXT) END IN ({placeholders})",
                    (kind, cutoff, *batch),
                ).fetchall()
                results.extend(json.loads(str(row["payload"])) for row in rows)
        return [row for row in results if not self._deleted(row)]

    @staticmethod
    def _deleted(row: dict[str, Any]) -> bool:
        try:
            return int(row.get("del_flag") or 0) == 1
        except (TypeError, ValueError):
            return False

    def customer_index_records(self) -> list[dict[str, Any]]:
        with self._connection() as connection:
            rows = connection.execute(
                "SELECT customer_id,channel_id,create_time,customer_type,del_flag,provider_updated_at FROM crm_customer_index"
            ).fetchall()
        return [dict(row) for row in rows]

    def customer_index_by_ids(self, customer_ids: set[str]) -> dict[str, dict[str, Any]]:
        if not customer_ids:
            return {}
        values: dict[str, dict[str, Any]] = {}
        ids = sorted(customer_ids)
        with self._connection() as connection:
            for index in range(0, len(ids), 500):
                batch = ids[index:index + 500]
                placeholders = ",".join("?" for _ in batch)
                rows = connection.execute(
                    f"SELECT customer_id,channel_id,create_time,customer_type FROM crm_customer_index WHERE del_flag=0 AND customer_id IN ({placeholders})",
                    batch,
                ).fetchall()
                values.update({str(row["customer_id"]): dict(row) for row in rows})
        return values

    def customer_index_in_range(self, channel_ids: set[str], start_date: str, end_date: str) -> dict[str, dict[str, Any]]:
        if not channel_ids:
            return {}
        placeholders = ",".join("?" for _ in channel_ids)
        with self._connection() as connection:
            rows = connection.execute(
                f"""
                SELECT customer_id,channel_id,create_time,customer_type
                FROM crm_customer_index
                WHERE del_flag=0 AND channel_id IN ({placeholders}) AND create_time BETWEEN ? AND ?
                """,
                (*sorted(channel_ids), f"{start_date} 00:00:00", f"{end_date} 23:59:59"),
            ).fetchall()
        return {str(row["customer_id"]): dict(row) for row in rows}

    def oa_metric_summary(
        self,
        channel_ids: set[str],
        start_date: str,
        end_date: str,
        request_id: str | None = None,
    ) -> dict[str, Any] | None:
        """Return an OA-owned headline snapshot, or ``None`` when not enabled.

        The endpoint is optional while the provider rolls it out.  Once a path
        is configured, errors must propagate: reporting locally-derived values
        as OA values would make an outage look like a successful sync.
        """
        if not self.client.settings.oa_summary_path or not channel_ids:
            return None
        key = (start_date, end_date, tuple(sorted(channel_ids)))
        now = time.monotonic()
        started_at = time.perf_counter()
        cache_state = "miss"
        outcome = "ok"
        flight: dict[str, Any] | None = None
        owner = False
        with self._oa_summary_lock:
            cached = self._oa_summary_cache.get(key)
            if cached and cached[0] > now:
                cache_state = "hit"
                result = dict(cached[1])
                flight = None
            else:
                flight = self._oa_summary_inflight.get(key)
                if flight is None:
                    flight = {"event": threading.Event(), "result": None, "error": None}
                    self._oa_summary_inflight[key] = flight
                    owner = True
                else:
                    cache_state = "joined"
        try:
            if cache_state == "hit":
                return result
            if not owner:
                assert flight is not None
                flight["event"].wait()
                if flight["error"] is not None:
                    raise flight["error"]
                value = flight["result"]
                return dict(value) if value is not None else None

            assert flight is not None
            value = self.client.oa_channel_summary(start_date, end_date, list(key[2]))
            if value is not None:
                with self._oa_summary_lock:
                    self._oa_summary_cache[key] = (
                        time.monotonic() + self.client.settings.oa_summary_cache_seconds,
                        dict(value),
                    )
            flight["result"] = dict(value) if value is not None else None
            return value
        except OpenPlatformError as error:
            outcome = safe_sync_error_code(error)
            if owner and flight is not None:
                flight["error"] = error
            raise
        except Exception:
            outcome = "SUMMARY_FAILED"
            if owner and flight is not None:
                flight["error"] = OpenPlatformError(503, "OPEN_PLATFORM_REQUEST_FAILED")
            raise
        finally:
            if owner and flight is not None:
                with self._oa_summary_lock:
                    self._oa_summary_inflight.pop(key, None)
                    flight["event"].set()
            try:
                range_days = (date.fromisoformat(end_date) - date.fromisoformat(start_date)).days + 1
            except ValueError:
                range_days = None
            event = {
                "event": "crm_gateway_oa_summary_timing",
                "cacheState": cache_state,
                "channelCount": len(key[2]),
                "rangeDays": range_days,
                "durationMs": round((time.perf_counter() - started_at) * 1000, 1),
                "outcome": outcome,
            }
            try:
                if request_id:
                    event["requestId"] = str(uuid.UUID(request_id))
            except (ValueError, AttributeError):
                pass
            _timing_logger.info(json.dumps(event, separators=(",", ":")))

    def metric_summary(
        self,
        channel_ids: set[str],
        start_date: str,
        end_date: str,
        request_id: str | None = None,
    ) -> dict[str, Any]:
        """Calculate dashboard counters from compact SQL indexes.

        A dashboard request must never deserialize every recent CRM record.
        The raw operating cache is retained for project drill-down only; the
        normal summary path works entirely from the customer/dispatch/deal
        ledgers and stays bounded as the CRM data volume grows.
        """
        if not channel_ids:
            return {
                "total_customers": 0, "valid_customers": 0,
                "dispatch_customers": 0, "new_customer_dispatch_customers": 0,
                "dispatch_organizations": 0, "deal_customers": 0,
                "deal_organizations": 0, "deal_amount": 0.0,
                "deal_orders": 0, "dispatch_deal_customers": 0,
            }
        channels = tuple(sorted(channel_ids))
        placeholders = ",".join("?" for _ in channels)
        bounds = (f"{start_date} 00:00:00", f"{end_date} 23:59:59")
        # Fetch a configured OA summary before calculating local drill-down
        # counters.  The latter are still needed for orders, organizations and
        # project views, but the four headline figures below must come from OA
        # when it explicitly provides them.
        oa_summary = self.oa_metric_summary(channel_ids, start_date, end_date, request_id)
        with self._connection() as connection:
            customers = connection.execute(
                f"""
                SELECT COUNT(*) AS total,
                       SUM(CASE WHEN customer_type IS NULL OR CAST(customer_type AS INTEGER) != 6 THEN 1 ELSE 0 END) AS valid
                FROM crm_customer_index
                WHERE del_flag=0 AND channel_id IN ({placeholders})
                  AND create_time BETWEEN ? AND ?
                """,
                (*channels, *bounds),
            ).fetchone()
            dispatches = connection.execute(
                f"""
                SELECT COUNT(DISTINCT dispatch.customer_id) AS customers,
                       COUNT(DISTINCT CASE WHEN customer.create_time BETWEEN ? AND ? THEN dispatch.customer_id END) AS new_customers,
                       COUNT(DISTINCT NULLIF(dispatch.org_id,'')) AS organizations
                FROM crm_dispatch_ledger AS dispatch INDEXED BY crm_dispatch_ledger_created
                CROSS JOIN crm_customer_index AS customer ON customer.customer_id=dispatch.customer_id
                WHERE dispatch.del_flag=0 AND dispatch.customer_deleted=0
                  AND dispatch.create_time BETWEEN ? AND ?
                  AND customer.del_flag=0 AND customer.channel_id IN ({placeholders})
                """,
                (*bounds, *bounds, *channels),
            ).fetchone()
            deals = connection.execute(
                f"""
                SELECT COUNT(DISTINCT deal.customer_id) AS customers,
                       COUNT(DISTINCT deal.deal_id) AS orders,
                       COUNT(DISTINCT NULLIF(deal.org_id,'')) AS organizations,
                       COALESCE(SUM(deal.amount),0) AS amount
                FROM crm_deal_ledger AS deal INDEXED BY crm_deal_ledger_created
                CROSS JOIN crm_customer_index AS customer ON customer.customer_id=deal.customer_id
                WHERE deal.del_flag=0 AND deal.customer_deleted=0 AND deal.is_valid=1
                  AND deal.create_time BETWEEN ? AND ?
                  AND customer.del_flag=0 AND customer.channel_id IN ({placeholders})
                """,
                (*bounds, *channels),
            ).fetchone()
            overlap = connection.execute(
                f"""
                SELECT COUNT(DISTINCT dispatch.customer_id) AS customers
                FROM crm_dispatch_ledger AS dispatch INDEXED BY crm_dispatch_ledger_created
                CROSS JOIN crm_customer_index AS customer ON customer.customer_id=dispatch.customer_id
                INNER JOIN crm_deal_ledger AS deal ON deal.customer_id=dispatch.customer_id
                WHERE dispatch.del_flag=0 AND dispatch.customer_deleted=0
                  AND dispatch.create_time BETWEEN ? AND ?
                  AND customer.del_flag=0
                  AND deal.del_flag=0 AND deal.customer_deleted=0 AND deal.is_valid=1
                  AND customer.channel_id IN ({placeholders})
                  AND deal.create_time BETWEEN ? AND ?
                """,
                (*bounds, *channels, *bounds),
            ).fetchone()
        result = {
            "total_customers": int(customers["total"] or 0),
            "valid_customers": int(customers["valid"] or 0),
            "dispatch_customers": int(dispatches["customers"] or 0),
            "new_customer_dispatch_customers": int(dispatches["new_customers"] or 0),
            "dispatch_organizations": int(dispatches["organizations"] or 0),
            "deal_customers": int(deals["customers"] or 0),
            "deal_organizations": int(deals["organizations"] or 0),
            "deal_amount": round(float(deals["amount"] or 0), 2),
            "deal_orders": int(deals["orders"] or 0),
            "dispatch_deal_customers": int(overlap["customers"] or 0),
        }
        if oa_summary is not None:
            result.update({
                "total_customers": oa_summary["total_customers"],
                "valid_customers": oa_summary["valid_customers"],
                "dispatch_customers": oa_summary["dispatch_customers"],
                "deal_amount": oa_summary["deal_amount"],
                "metric_source": "OA_CHANNEL_SUMMARY",
                "data_as_of": oa_summary.get("data_as_of"),
            })
        else:
            result["metric_source"] = "WORKBENCH_DERIVED"
        return result

    def recent_deal_ledger_rows(self, channel_ids: set[str], start_date: str, end_date: str, limit: int) -> list[dict[str, Any]]:
        """Return a small ordered list for the home-page celebration card."""
        if not channel_ids:
            return []
        placeholders = ",".join("?" for _ in channel_ids)
        with self._connection() as connection:
            rows = connection.execute(
                f"""
                SELECT deal.deal_id,deal.customer_id,deal.create_time,deal.dispatch_id,deal.org_id,deal.amount
                FROM crm_deal_ledger AS deal
                INNER JOIN crm_customer_index AS customer ON customer.customer_id=deal.customer_id
                WHERE customer.del_flag=0 AND deal.del_flag=0 AND deal.customer_deleted=0 AND deal.is_valid=1
                  AND customer.channel_id IN ({placeholders})
                  AND deal.create_time BETWEEN ? AND ?
                ORDER BY deal.create_time DESC, deal.deal_id DESC
                LIMIT ?
                """,
                (*sorted(channel_ids), f"{start_date} 00:00:00", f"{end_date} 23:59:59", limit),
            ).fetchall()
        return [dict(row) for row in rows]

    def records_by_ids(self, kind: str, record_ids: set[str]) -> dict[str, dict[str, Any]]:
        """Read only specifically requested raw operating records."""
        if not record_ids:
            return {}
        results: dict[str, dict[str, Any]] = {}
        ids = sorted(record_ids)
        cutoff = (beijing_now().date() - timedelta(days=self.client.settings.priority_days - 1)).isoformat() if kind in BUSINESS_OBJECTS else None
        with self._connection() as connection:
            for offset in range(0, len(ids), 500):
                batch = ids[offset:offset + 500]
                placeholders = ",".join("?" for _ in batch)
                if cutoff:
                    rows = connection.execute(
                        f"SELECT record_id,payload FROM crm_record WHERE kind=? AND event_date>=? AND record_id IN ({placeholders})",
                        (kind, cutoff, *batch),
                    ).fetchall()
                else:
                    rows = connection.execute(
                        f"SELECT record_id,payload FROM crm_record WHERE kind=? AND record_id IN ({placeholders})",
                        (kind, *batch),
                    ).fetchall()
                for row in rows:
                    results[str(row["record_id"])] = json.loads(str(row["payload"]))
        return results

    def enrich_operational_ledger_dimensions(self, batch_size: int = 5_000) -> int:
        """Backfill newly indexed ledger dimensions in small background batches."""
        if self.meta("bootstrap_status") != "COMPLETE":
            return 0
        cutoff = (beijing_now().date() - timedelta(days=self.client.settings.priority_days - 1)).isoformat()
        marker = f"{LEDGER_DIMENSION_BACKFILL_VERSION}:{cutoff}"
        if self.meta("ledger_dimension_backfill_complete") == marker:
            return 0
        state = self.meta("ledger_dimension_backfill_state") or "dispatches:"
        try:
            kind, cursor = state.split(":", 1)
        except ValueError:
            kind, cursor = "dispatches", ""
        if kind not in {"dispatches", "deals"}:
            kind, cursor = "dispatches", ""
        with self._connection() as connection:
            rows = connection.execute(
                """
                SELECT record_id,payload FROM crm_record
                WHERE kind=? AND event_date>=? AND record_id>?
                ORDER BY record_id LIMIT ?
                """,
                (kind, cutoff, cursor, batch_size),
            ).fetchall()
            if not rows:
                if kind == "dispatches":
                    self.set_meta("ledger_dimension_backfill_state", "deals:")
                else:
                    self.set_meta("ledger_dimension_backfill_complete", marker)
                    self.delete_meta("ledger_dimension_backfill_state")
                return 0
            last_id = str(rows[-1]["record_id"])
            if kind == "dispatches":
                values = []
                for row in rows:
                    payload = json.loads(str(row["payload"]))
                    values.append((str(payload.get("org_id")) if payload.get("org_id") is not None else None, str(row["record_id"])))
                connection.executemany("UPDATE crm_dispatch_ledger SET org_id=COALESCE(?,org_id) WHERE dispatch_id=?", values)
            else:
                values = []
                for row in rows:
                    payload = json.loads(str(row["payload"]))
                    values.append((
                        str(payload.get("dispatch_id")) if payload.get("dispatch_id") is not None else None,
                        str(payload.get("org_id")) if payload.get("org_id") is not None else None,
                        str(row["record_id"]),
                    ))
                connection.executemany(
                    "UPDATE crm_deal_ledger SET dispatch_id=COALESCE(?,dispatch_id),org_id=COALESCE(?,org_id) WHERE deal_id=?",
                    values,
                )
        self.set_meta("ledger_dimension_backfill_state", f"{kind}:{last_id}")
        return len(rows)

    @staticmethod
    def _event_date(kind: str, row: dict[str, Any]) -> str | None:
        # deal-items can be queried by create_time but the Open Platform does
        # not return it.  Its documented deal_date remains the usable period
        # attribute for bounded local retention.
        time_field = "deal_date" if kind == "deal_items" else "create_time"
        value = str(row.get(time_field) or "")[:10]
        try:
            return date.fromisoformat(value).isoformat()
        except ValueError:
            return None

    @staticmethod
    def _valid_deal(row: dict[str, Any]) -> int:
        return int(int(row.get("deal_status") or 0) != 2 and int(row.get("transaction_type") or 0) != 0)

    def _upsert_customer_index(self, rows: list[dict[str, Any]]) -> None:
        now = beijing_now().isoformat(timespec="seconds")
        values = []
        for row in rows:
            customer_id = row.get("customer_id")
            if customer_id is None:
                continue
            values.append((
                str(customer_id),
                str(row.get("channel_id")) if row.get("channel_id") is not None else None,
                str(row.get("create_time") or ""),
                str(row.get("customer_type")) if row.get("customer_type") is not None else None,
                int(row.get("del_flag") or 0),
                str(row.get("update_time") or ""),
                now,
            ))
        if not values:
            return
        with self._connection() as connection:
            connection.executemany(
                """
                INSERT INTO crm_customer_index(customer_id,channel_id,create_time,customer_type,del_flag,provider_updated_at,indexed_at)
                VALUES(?,?,?,?,?,?,?)
                ON CONFLICT(customer_id) DO UPDATE SET
                  channel_id=CASE WHEN excluded.provider_updated_at >= crm_customer_index.provider_updated_at THEN excluded.channel_id ELSE crm_customer_index.channel_id END,
                  create_time=CASE WHEN excluded.provider_updated_at >= crm_customer_index.provider_updated_at THEN excluded.create_time ELSE crm_customer_index.create_time END,
                  customer_type=CASE WHEN excluded.provider_updated_at >= crm_customer_index.provider_updated_at THEN excluded.customer_type ELSE crm_customer_index.customer_type END,
                  del_flag=CASE WHEN excluded.provider_updated_at >= crm_customer_index.provider_updated_at THEN excluded.del_flag ELSE crm_customer_index.del_flag END,
                  provider_updated_at=MAX(crm_customer_index.provider_updated_at,excluded.provider_updated_at),
                  indexed_at=excluded.indexed_at
                """,
                values,
            )
            # The provider currently does not always bump child update_time
            # when a customer is deleted.  Preserve child rows for recovery,
            # but make their business meaning explicitly inactive immediately.
            connection.executemany(
                "UPDATE crm_dispatch_ledger SET customer_deleted=? WHERE customer_id=?",
                [(item[4], item[0]) for item in values],
            )
            connection.executemany(
                "UPDATE crm_deal_ledger SET customer_deleted=? WHERE customer_id=?",
                [(item[4], item[0]) for item in values],
            )

    def _upsert_operational(self, kind: str, rows: list[dict[str, Any]]) -> None:
        id_field = OBJECTS[kind][0]
        now = beijing_now().isoformat(timespec="seconds")
        cutoff = (beijing_now().date() - timedelta(days=self.client.settings.priority_days - 1)).isoformat()
        values = []
        for row in rows:
            record_id = row.get(id_field)
            if record_id is None:
                continue
            event_date = self._event_date(kind, row)
            # Incremental queries use update_time, so they can return a
            # correction to an old dispatch or deal.  Preserve it in the
            # compact ledger, but never reintroduce its raw payload into the
            # short-lived operating cache.
            if kind in BUSINESS_OBJECTS and (event_date is None or event_date < cutoff):
                continue
            values.append((kind, str(record_id), json.dumps(row, ensure_ascii=False, separators=(",", ":")), str(row.get("update_time") or ""), event_date, now))
        if not values:
            return
        with self._connection() as connection:
            connection.executemany(
                """
                INSERT INTO crm_record(kind,record_id,payload,provider_updated_at,event_date,mirrored_at)
                VALUES(?,?,?,?,?,?)
                ON CONFLICT(kind,record_id) DO UPDATE SET
                  payload=CASE WHEN excluded.provider_updated_at >= crm_record.provider_updated_at THEN excluded.payload ELSE crm_record.payload END,
                  provider_updated_at=MAX(crm_record.provider_updated_at,excluded.provider_updated_at),
                  event_date=CASE WHEN excluded.provider_updated_at >= crm_record.provider_updated_at THEN excluded.event_date ELSE crm_record.event_date END,
                  mirrored_at=excluded.mirrored_at
                """,
                values,
            )

    def _upsert_history_ledger(self, kind: str, rows: list[dict[str, Any]]) -> None:
        now = beijing_now().isoformat(timespec="seconds")
        if kind == "dispatches":
            values = [
                (str(row["dispatch_id"]), str(row["customer_id"]), str(row.get("create_time") or ""), str(row.get("org_id")) if row.get("org_id") is not None else None, int(row.get("del_flag") or 0), str(row.get("update_time") or ""), now)
                for row in rows if row.get("dispatch_id") is not None and row.get("customer_id") is not None and row.get("create_time")
            ]
            if not values:
                return
            with self._connection() as connection:
                connection.executemany(
                    """
                    INSERT INTO crm_dispatch_ledger(dispatch_id,customer_id,create_time,org_id,del_flag,provider_updated_at,indexed_at)
                    VALUES(?,?,?,?,?,?,?)
                    ON CONFLICT(dispatch_id) DO UPDATE SET
                      customer_id=CASE WHEN excluded.provider_updated_at >= crm_dispatch_ledger.provider_updated_at THEN excluded.customer_id ELSE crm_dispatch_ledger.customer_id END,
                      create_time=CASE WHEN excluded.provider_updated_at >= crm_dispatch_ledger.provider_updated_at THEN excluded.create_time ELSE crm_dispatch_ledger.create_time END,
                      org_id=CASE WHEN excluded.provider_updated_at >= crm_dispatch_ledger.provider_updated_at THEN excluded.org_id ELSE crm_dispatch_ledger.org_id END,
                      del_flag=CASE WHEN excluded.provider_updated_at >= crm_dispatch_ledger.provider_updated_at THEN excluded.del_flag ELSE crm_dispatch_ledger.del_flag END,
                      provider_updated_at=MAX(crm_dispatch_ledger.provider_updated_at,excluded.provider_updated_at),
                      indexed_at=excluded.indexed_at
                    """,
                    values,
                )
            return
        if kind == "deals":
            values = [
                (str(row["deal_id"]), str(row["customer_id"]), str(row.get("create_time") or ""), str(row.get("dispatch_id")) if row.get("dispatch_id") is not None else None, str(row.get("org_id")) if row.get("org_id") is not None else None, float(row.get("amount") or 0), self._valid_deal(row), int(row.get("del_flag") or 0), str(row.get("update_time") or ""), now)
                for row in rows if row.get("deal_id") is not None and row.get("customer_id") is not None and row.get("create_time")
            ]
            if not values:
                return
            with self._connection() as connection:
                connection.executemany(
                    """
                    INSERT INTO crm_deal_ledger(deal_id,customer_id,create_time,dispatch_id,org_id,amount,is_valid,del_flag,provider_updated_at,indexed_at)
                    VALUES(?,?,?,?,?,?,?,?,?,?)
                    ON CONFLICT(deal_id) DO UPDATE SET
                      customer_id=CASE WHEN excluded.provider_updated_at >= crm_deal_ledger.provider_updated_at THEN excluded.customer_id ELSE crm_deal_ledger.customer_id END,
                      create_time=CASE WHEN excluded.provider_updated_at >= crm_deal_ledger.provider_updated_at THEN excluded.create_time ELSE crm_deal_ledger.create_time END,
                      dispatch_id=CASE WHEN excluded.provider_updated_at >= crm_deal_ledger.provider_updated_at THEN excluded.dispatch_id ELSE crm_deal_ledger.dispatch_id END,
                      org_id=CASE WHEN excluded.provider_updated_at >= crm_deal_ledger.provider_updated_at THEN excluded.org_id ELSE crm_deal_ledger.org_id END,
                      amount=CASE WHEN excluded.provider_updated_at >= crm_deal_ledger.provider_updated_at THEN excluded.amount ELSE crm_deal_ledger.amount END,
                      is_valid=CASE WHEN excluded.provider_updated_at >= crm_deal_ledger.provider_updated_at THEN excluded.is_valid ELSE crm_deal_ledger.is_valid END,
                      del_flag=CASE WHEN excluded.provider_updated_at >= crm_deal_ledger.provider_updated_at THEN excluded.del_flag ELSE crm_deal_ledger.del_flag END,
                      provider_updated_at=MAX(crm_deal_ledger.provider_updated_at,excluded.provider_updated_at),
                      indexed_at=excluded.indexed_at
                    """,
                    values,
                )

    def _persist(self, kind: str, rows: list[dict[str, Any]], modes: tuple[str, ...]) -> None:
        if kind == "customers":
            self._upsert_customer_index(rows)
        if "operational" in modes and kind != "customers":
            self._upsert_operational(kind, rows)
        if "history-ledger" in modes:
            self._upsert_history_ledger(kind, rows)

    def _upsert(self, kind: str, rows: list[dict[str, Any]]) -> None:
        """Compatibility helper retained for local tools and gateway tests."""
        modes = ("operational", "history-ledger") if kind in {"dispatches", "deals"} else ("operational",)
        self._persist(kind, rows, modes)

    def prune_replaced_raw_records(self) -> int:
        """Delete only raw rows already replaced by the index and ledgers.

        The customer index must be complete before customer raw rows go.  The
        historical ledger must cover all prior business dates before old event
        rows go.  This keeps migration recoverable while preventing the new
        gateway from becoming a permanent full raw CRM mirror.
        """
        removed = 0
        cutoff = (beijing_now().date() - timedelta(days=self.client.settings.priority_days - 1)).isoformat()
        customer_index_ready = self.meta("customer_index_status") == "COMPLETE"
        history_ready = self.meta("history_status") == "COMPLETE"
        with self._connection() as connection:
            if customer_index_ready:
                cursor = connection.execute("DELETE FROM crm_record WHERE kind='customers'")
                removed += max(0, cursor.rowcount)
            if history_ready:
                placeholders = ",".join("?" for _ in BUSINESS_OBJECTS)
                cursor = connection.execute(
                    f"DELETE FROM crm_record WHERE kind IN ({placeholders}) AND (event_date IS NULL OR event_date<?)",
                    (*sorted(BUSINESS_OBJECTS), cutoff),
                )
                removed += max(0, cursor.rowcount)
        if removed:
            self.set_meta("last_raw_cache_prune_at", beijing_now().isoformat(timespec="seconds"))
        return removed

    @staticmethod
    def _checkpoint_key(namespace: str, kind: str, field: str, low: str, high: str, suffix: str) -> str:
        return f"sync:{namespace}:{kind}:{field}:{low}:{high}:{suffix}"

    def _sync_page_window(
        self,
        kind: str,
        endpoint: str,
        filters: list[dict[str, Any]],
        properties: list[str],
        namespace: str | None,
        field: str,
        low: str,
        high: str,
        persist_modes: tuple[str, ...] = ("operational",),
        stats: dict[str, int] | None = None,
    ) -> int:
        """Persist every page before advancing its provider cursor.

        If the provider rate-limits a later page, a later process resumes from
        the stored cursor.  Replaying a page after a crash is safe because
        records are upserted by provider id.
        """
        done_key = self._checkpoint_key(namespace, kind, field, low, high, "done") if namespace else None
        if done_key and self.meta(done_key) == "1":
            return 0
        cursor_key = self._checkpoint_key(namespace, kind, field, low, high, "cursor") if namespace else None
        after = self.meta(cursor_key) if cursor_key else None
        after = after or "0"
        count = 0
        while True:
            rows, next_after = self.client.search_page(endpoint, after, filters=filters, properties=properties)
            self._persist(kind, rows, persist_modes)
            count += len(rows)
            if stats is not None:
                stats["pageCount"] += 1
                stats["fetchedRows"] += len(rows)
            if not next_after:
                if cursor_key:
                    self.delete_meta(cursor_key)
                if done_key:
                    self.set_meta(done_key, "1")
                return count
            if cursor_key:
                self.set_meta(cursor_key, next_after)
            after = next_after

    def _has_usable_operating_window(self, start_date: str, end_date: str) -> bool:
        """Whether a prior gateway run already covers the current window.

        A schema-only upgrade must not reread hundreds of thousands of recent
        business rows when the durable operating cache already spans the whole
        priority window.  This is deliberately conservative: the customer,
        dispatch and conversion inputs for the operational dashboards must
        each have an event date at both ends of the requested window.  Deal
        item rows are supplementary project-level detail and can finish in
        the background without delaying the core data surface. Customer
        attribution still waits for the independent full index.
        """
        with self._connection() as connection:
            for kind in ("dispatches", "dispatch_items", "deals"):
                row = connection.execute(
                    "SELECT MIN(event_date) AS first_date, MAX(event_date) AS last_date, COUNT(*) AS total "
                    "FROM crm_record WHERE kind=? AND event_date IS NOT NULL",
                    (kind,),
                ).fetchone()
                if not row or int(row["total"] or 0) == 0:
                    return False
                if str(row["first_date"] or "") > start_date or str(row["last_date"] or "") < end_date:
                    return False
        return True

    def sync_object(
        self,
        kind: str,
        start_date: str | None = None,
        end_date: str | None = None,
        update: bool = False,
        checkpoint_namespace: str | None = None,
        persist_modes: tuple[str, ...] = ("operational",),
        sync_run_id: str | None = None,
        sync_phase: str = "manual",
    ) -> int:
        if kind not in OBJECTS:
            raise ValueError("unknown CRM object")
        _, time_field, endpoint = OBJECTS[kind]
        # The Open Platform defaults to hiding deleted rows.  Asking for both
        # states is mandatory for an upsert-based cache; otherwise a deletion
        # is indistinguishable from "nothing changed" forever.
        run_id = uuid.uuid4().hex
        if sync_run_id:
            try:
                run_id = uuid.UUID(sync_run_id).hex
            except (ValueError, AttributeError):
                pass
        phase = sync_phase if sync_phase in {"bootstrap", "customer_index", "history", "incremental", "manual"} else "other"
        mode = "dictionary" if time_field is None else ("update_time" if update else str(time_field))
        stats = {"pageCount": 0, "fetchedRows": 0}
        started_at = time.perf_counter()
        outcome = "ok"
        try:
            # The Open Platform defaults to hiding deleted rows.  Asking for
            # both states is mandatory for an upsert-based cache; otherwise a
            # deletion is indistinguishable from "nothing changed" forever.
            deletion_filter = {"field": "del_flag", "op": "in", "values": [0, 1]}
            if time_field is None:
                return self._sync_page_window(
                    kind, endpoint, [deletion_filter], OBJECT_PROPERTIES[kind],
                    checkpoint_namespace, "all", "all", "all", persist_modes, stats,
                )
            if not start_date or not end_date:
                raise ValueError("business object sync requires a date range")
            count = 0
            field = "update_time" if update else time_field
            for low, high in day_windows(start_date, end_date):
                if field in {"create_time", "update_time"}:
                    value, high_value = f"{low} 00:00:00", f"{high} 23:59:59"
                else:
                    value, high_value = low, high
                count += self._sync_page_window(
                    kind,
                    endpoint,
                    [{"field": field, "op": "between", "value": value, "high_value": high_value}, deletion_filter],
                    OBJECT_PROPERTIES[kind],
                    checkpoint_namespace,
                    field,
                    low,
                    high,
                    persist_modes,
                    stats,
                )
            return count
        except OpenPlatformError as error:
            outcome = safe_sync_error_code(error)
            raise
        except Exception:
            outcome = "SYNC_FAILED"
            raise
        finally:
            _timing_logger.info(json.dumps({
                "event": "crm_gateway_sync_object_timing",
                "runId": run_id,
                "syncId": uuid.uuid4().hex,
                "phase": phase,
                "object": kind,
                "mode": mode,
                "pageCount": stats["pageCount"],
                "fetchedRows": stats["fetchedRows"],
                "durationMs": round((time.perf_counter() - started_at) * 1000, 1),
                "outcome": outcome,
            }, separators=(",", ":")))

    def bootstrap(self, end_date: str | None = None, sync_run_id: str | None = None) -> dict[str, int]:
        """Fill dictionary data and the current operating window.

        This phase intentionally does not import old dispatch/deal rows.  A
        full customer index is resumed separately because it is the minimum
        information needed to attribute an old customer dispatched today.
        """
        end = end_date or beijing_now().date().isoformat()
        start = self.client.settings.bootstrap_start
        if date.fromisoformat(start) > date.fromisoformat(end):
            raise ValueError("bootstrap start is after end")
        priority_start = max(date.fromisoformat(start), date.fromisoformat(end) - timedelta(days=self.client.settings.priority_days - 1))
        run_id = sync_run_id or uuid.uuid4().hex
        with self._sync_lock:
            self.set_meta("bootstrap_status", "RUNNING")
            self.set_meta("sync_phase", "PRIORITY_WINDOW")
            self.delete_meta("last_sync_error")
            totals = {kind: 0 for kind in OBJECTS}
            try:
                for kind in ("channels", "channel_types", "projects", "project_types", "organizations", "organization_types", "employees", "departments"):
                    self.set_meta("sync_current_object", kind)
                    totals[kind] = self.sync_object(kind, checkpoint_namespace="priority-v3:metadata", sync_run_id=run_id, sync_phase="bootstrap")
                if self._has_usable_operating_window(priority_start.isoformat(), end):
                    self.set_meta("operating_cache_status", "REUSED")
                    self.set_meta("project_deal_items_status", "PENDING")
                else:
                    for kind in ("customers", "dispatches", "dispatch_items", "deals", "deal_items"):
                        self.set_meta("sync_current_object", kind)
                        modes = ("operational", "history-ledger") if kind in {"dispatches", "deals"} else ("operational",)
                        totals[kind] = self.sync_object(kind, priority_start.isoformat(), end, checkpoint_namespace="priority-v3:business", persist_modes=modes, sync_run_id=run_id, sync_phase="bootstrap")
                    self.set_meta("operating_cache_status", "REBUILT")
                self.set_meta("coverage_start", priority_start.isoformat())
                self.set_meta("coverage_end", end)
                if not self.meta("customer_index_status"):
                    self.set_meta("customer_index_status", "PENDING")
                if not self.meta("history_status"):
                    self.set_meta("history_status", "PENDING")
                self.set_meta("bootstrap_status", "COMPLETE")
                self.set_meta("sync_phase", "CUSTOMER_INDEX_PENDING")
                self.delete_meta("sync_current_object")
                self.set_meta("last_incremental_sync", self._sync_watermark())
                self.set_meta("last_incremental_checked_at", datetime.now(timezone.utc).isoformat(timespec="seconds"))
                self.set_meta("last_successful_sync_at", datetime.now(timezone.utc).isoformat(timespec="seconds"))
                return totals
            except OpenPlatformError as error:
                status = "PAUSED_RATE_LIMIT" if error.status == 429 else "PAUSED_ERROR"
                self.set_meta("bootstrap_status", status)
                self.set_meta("sync_phase", status)
                self.set_meta("last_sync_error", safe_sync_error_code(error))
                self.set_meta("last_sync_failed_at", datetime.now(timezone.utc).isoformat(timespec="seconds"))
                raise

    def sync_customer_index(self, end_date: str | None = None, sync_run_id: str | None = None) -> dict[str, int]:
        """Build the durable customer-to-channel index without raw customer rows."""
        end = end_date or beijing_now().date().isoformat()
        start = self.client.settings.bootstrap_start
        if date.fromisoformat(start) > date.fromisoformat(end):
            raise ValueError("customer index start is after end")
        run_id = sync_run_id or uuid.uuid4().hex
        with self._sync_lock:
            self.set_meta("customer_index_status", "RUNNING")
            self.set_meta("sync_phase", "CUSTOMER_INDEX")
            self.set_meta("sync_current_object", "customers")
            try:
                count = self.sync_object("customers", start, end, checkpoint_namespace="customer-index", persist_modes=("customer-index",), sync_run_id=run_id, sync_phase="customer_index")
                self.set_meta("customer_index_coverage_start", start)
                self.set_meta("customer_index_coverage_end", end)
                self.set_meta("customer_index_status", "COMPLETE")
                self.set_meta("sync_phase", "INCREMENTAL_READY")
                self.delete_meta("sync_current_object")
                self.delete_meta("last_sync_error")
                self.set_meta("last_customer_index_sync_at", datetime.now(timezone.utc).isoformat(timespec="seconds"))
                self.set_meta("last_successful_sync_at", datetime.now(timezone.utc).isoformat(timespec="seconds"))
                self.prune_replaced_raw_records()
                return {"customers": count}
            except OpenPlatformError as error:
                status = "PAUSED_RATE_LIMIT" if error.status == 429 else "PAUSED_ERROR"
                self.set_meta("customer_index_status", status)
                self.set_meta("sync_phase", status)
                self.set_meta("last_sync_error", safe_sync_error_code(error))
                self.set_meta("last_sync_failed_at", datetime.now(timezone.utc).isoformat(timespec="seconds"))
                raise

    def sync_history(self, end_date: str | None = None, sync_run_id: str | None = None) -> dict[str, int]:
        """Advance one compact historical ledger window.

        Historical dispatch value only needs a dispatch/deal ledger.  This
        method therefore never retains historical project/item payloads.
        """
        coverage_start = self.meta("coverage_start")
        if not coverage_start:
            raise MirrorSyncing("CRM_PRIORITY_SYNC_REQUIRED")
        start = self._history_start()
        history_end = min(date.fromisoformat(end_date or (date.fromisoformat(coverage_start) - timedelta(days=1)).isoformat()), date.fromisoformat(coverage_start) - timedelta(days=1))
        # If the requested scope is extended backwards after a prior run,
        # resume safely from the newly requested earlier boundary.  Ledger
        # upserts are idempotent, so overlap is harmless and no raw CRM
        # records are retained for this backfill.
        previous_start_text = self.meta("history_coverage_start")
        try:
            previous_start = date.fromisoformat(previous_start_text) if previous_start_text else None
        except ValueError:
            previous_start = None
        if previous_start and start < previous_start:
            self.set_meta("history_next_date", start.isoformat())
            self.set_meta("history_status", "PENDING")
        cursor_text = self.meta("history_next_date") or start.isoformat()
        cursor = date.fromisoformat(cursor_text)
        if history_end < start or cursor > history_end:
            operating_end_text = self.meta("coverage_end") or history_end.isoformat()
            try:
                operating_end = date.fromisoformat(operating_end_text)
            except ValueError:
                operating_end = history_end
            self.set_meta("history_status", "COMPLETE")
            self.set_meta("history_coverage_start", start.isoformat())
            self.set_meta("history_coverage_end", max(history_end, operating_end).isoformat())
            self.set_meta("last_successful_history_sync_at", datetime.now(timezone.utc).isoformat(timespec="seconds"))
            self.prune_replaced_raw_records()
            return {"dispatches": 0, "deals": 0}
        window_end = min(history_end, cursor + timedelta(days=self.client.settings.history_step_days - 1))
        totals = {"dispatches": 0, "deals": 0}
        run_id = sync_run_id or uuid.uuid4().hex
        with self._sync_lock:
            self.set_meta("history_status", "RUNNING")
            try:
                namespace = f"history-ledger:{cursor.isoformat()}:{window_end.isoformat()}"
                for kind in ("dispatches", "deals"):
                    self.set_meta("sync_current_object", kind)
                    totals[kind] = self.sync_object(kind, cursor.isoformat(), window_end.isoformat(), checkpoint_namespace=namespace, persist_modes=("history-ledger",), sync_run_id=run_id, sync_phase="history")
                next_date = window_end + timedelta(days=1)
                self.set_meta("history_next_date", next_date.isoformat())
                self.set_meta("history_coverage_start", start.isoformat())
                complete = next_date > history_end
                if complete:
                    operating_end_text = self.meta("coverage_end") or history_end.isoformat()
                    try:
                        coverage_end = max(window_end, date.fromisoformat(operating_end_text))
                    except ValueError:
                        coverage_end = window_end
                    self.set_meta("history_coverage_end", coverage_end.isoformat())
                else:
                    self.set_meta("history_coverage_end", window_end.isoformat())
                self.set_meta("history_status", "COMPLETE" if complete else "PENDING")
                self.delete_meta("sync_current_object")
                self.set_meta("last_successful_history_sync_at", datetime.now(timezone.utc).isoformat(timespec="seconds"))
                if complete:
                    self.prune_replaced_raw_records()
                return totals
            except OpenPlatformError as error:
                self.set_meta("history_status", "PAUSED_RATE_LIMIT" if error.status == 429 else "PAUSED_ERROR")
                self.set_meta("last_sync_error", safe_sync_error_code(error))
                self.set_meta("last_sync_failed_at", datetime.now(timezone.utc).isoformat(timespec="seconds"))
                raise

    def sync_incremental(self, sync_run_id: str | None = None) -> dict[str, int]:
        """Refresh changed rows with a small overlap, using provider server time semantics."""
        if self.meta("bootstrap_status") != "COMPLETE":
            raise MirrorSyncing(self._sync_wait_reason())
        now = beijing_now()
        previous = self.meta("last_incremental_sync")
        try:
            start = datetime.fromisoformat(previous).date() if previous else now.date() - timedelta(days=1)
        except ValueError:
            start = now.date() - timedelta(days=1)
        start = min(start, now.date())
        totals = {kind: 0 for kind in OBJECTS}
        run_id = sync_run_id or uuid.uuid4().hex
        with self._sync_lock:
            namespace = f"incremental:{previous or start.isoformat()}"
            try:
                for kind in ("channels", "channel_types", "projects", "project_types", "organizations", "organization_types", "employees", "departments"):
                    self.set_meta("sync_current_object", kind)
                    totals[kind] = self.sync_object(kind, checkpoint_namespace=namespace, sync_run_id=run_id, sync_phase="incremental")
                for kind in ("customers", "dispatches", "dispatch_items", "deals", "deal_items"):
                    self.set_meta("sync_current_object", kind)
                    modes = ("operational", "history-ledger") if kind in {"dispatches", "deals"} else ("operational",)
                    totals[kind] = self.sync_object(kind, start.isoformat(), now.date().isoformat(), update=True, checkpoint_namespace=namespace, persist_modes=modes, sync_run_id=run_id, sync_phase="incremental")
                # Since Open Platform v3, deletion updates now advance
                # update_time.  The remaining non-incremental case is a
                # customer merge: it can attach old dispatch records without
                # changing their timestamps.  Re-read the bounded operating
                # window daily so live dashboards stay complete without
                # turning the gateway into a permanent full raw mirror.
                rescan_date = now.date().isoformat()
                if self.meta("last_dispatch_merge_rescan_date") != rescan_date:
                    rescan_start = (now.date() - timedelta(days=self.client.settings.priority_days - 1)).isoformat()
                    rescan_namespace = f"dispatch-merge-rescan:{rescan_date}"
                    for kind in ("dispatches", "dispatch_items"):
                        self.set_meta("sync_current_object", kind)
                        modes = ("operational", "history-ledger") if kind == "dispatches" else ("operational",)
                        totals[kind] += self.sync_object(kind, rescan_start, rescan_date, checkpoint_namespace=rescan_namespace, persist_modes=modes, sync_run_id=run_id, sync_phase="incremental")
                    self.set_meta("last_dispatch_merge_rescan_date", rescan_date)
                # Older operating-cache items were fetched before v3 exposed
                # data_name.  Backfill the same bounded window once so a
                # project category is never silently inferred from data_type.
                if self.meta("project_label_backfill_version") != PROJECT_LABEL_BACKFILL_VERSION:
                    backfill_start = (now.date() - timedelta(days=self.client.settings.priority_days - 1)).isoformat()
                    backfill_namespace = f"project-label-backfill:{PROJECT_LABEL_BACKFILL_VERSION}"
                    for kind in ("dispatch_items", "deal_items"):
                        self.set_meta("sync_current_object", kind)
                        totals[kind] += self.sync_object(kind, backfill_start, rescan_date, checkpoint_namespace=backfill_namespace, sync_run_id=run_id, sync_phase="incremental")
                    self.set_meta("project_label_backfill_version", PROJECT_LABEL_BACKFILL_VERSION)
                self.set_meta("last_incremental_sync", self._sync_watermark(now))
                self.set_meta("last_incremental_checked_at", datetime.now(timezone.utc).isoformat(timespec="seconds"))
                self.set_meta("last_successful_sync_at", datetime.now(timezone.utc).isoformat(timespec="seconds"))
                self.set_meta("coverage_end", now.date().isoformat())
                if self.meta("customer_index_status") == "COMPLETE":
                    self.set_meta("customer_index_coverage_end", now.date().isoformat())
                # Once the compact historical ledger is complete through the
                # operating window, every subsequent incremental pass extends
                # its known contiguous end date.  Without this, a correct
                # recent ledger can be incorrectly reported as unavailable.
                if self.meta("history_status") == "COMPLETE":
                    self.set_meta("history_coverage_end", now.date().isoformat())
                self.delete_meta("last_sync_error")
                self.delete_meta("sync_current_object")
            except OpenPlatformError as error:
                self.set_meta("last_sync_error", safe_sync_error_code(error))
                self.set_meta("last_sync_failed_at", datetime.now(timezone.utc).isoformat(timespec="seconds"))
                raise
        return totals

    def _sync_watermark(self, fallback: datetime | None = None) -> str:
        """Use a usable provider timestamp, never an opaque ping epoch."""
        server_time = self.client.last_server_time
        if server_time:
            try:
                # The documented search response uses a server datetime.  Only
                # accept that format; a numeric ping timestamp is not a query
                # boundary and must not poison the next incremental window.
                datetime.fromisoformat(server_time)
                return server_time
            except ValueError:
                pass
        return (fallback or beijing_now()).isoformat(timespec="seconds")

    def incremental_age_seconds(self) -> float | None:
        """Age of the last completed refresh measured by the gateway clock."""
        value = self.meta("last_incremental_checked_at")
        if not value:
            return None
        try:
            then = datetime.fromisoformat(value)
            if then.tzinfo is None:
                then = then.replace(tzinfo=timezone.utc)
            return max(0.0, (datetime.now(timezone.utc) - then.astimezone(timezone.utc)).total_seconds())
        except ValueError:
            return None

    def _sync_wait_reason(self) -> str:
        current = self.meta("sync_current_object") or "preparing"
        return f"CRM_SYNC_PAUSED_RATE_LIMIT:{current}" if self.meta("bootstrap_status") == "PAUSED_RATE_LIMIT" else f"CRM_PRIORITY_SYNCING:{current}"

    def require_ready(self, start_date: str | None = None) -> None:
        if self.meta("bootstrap_status") != "COMPLETE":
            raise MirrorSyncing(self._sync_wait_reason())
        index_status = self.meta("customer_index_status")
        if index_status != "COMPLETE":
            current = self.meta("sync_current_object") or "customers"
            if index_status == "PAUSED_RATE_LIMIT":
                raise MirrorSyncing(f"CRM_CUSTOMER_INDEX_PAUSED_RATE_LIMIT:{current}")
            raise MirrorSyncing(f"CRM_CUSTOMER_INDEX_SYNCING:{current}")
        coverage_start = self.meta("coverage_start")
        if start_date and coverage_start and start_date < coverage_start:
            raise MirrorSyncing("CRM_HISTORY_SYNCING")

    def require_history_ready(self, start_date: str, end_date: str) -> None:
        self.require_ready()
        coverage_start = self.meta("history_coverage_start")
        coverage_end = self.meta("history_coverage_end")
        if not coverage_start or not coverage_end or start_date < coverage_start or end_date > coverage_end:
            raise MirrorSyncing("CRM_HISTORY_SYNCING")

    def historical_summary(self, channel_ids: set[str], start_date: str, end_date: str) -> dict[str, Any]:
        """Aggregate durable ledger rows without loading them into process memory."""
        if not channel_ids:
            return {"dispatch_customers": 0, "deal_customers": 0, "deal_amount": 0.0, "deal_orders": 0, "dispatch_deal_customers": 0}
        placeholders = ",".join("?" for _ in channel_ids)
        scope = tuple(sorted(channel_ids))
        bounds = (f"{start_date} 00:00:00", f"{end_date} 23:59:59")
        with self._connection() as connection:
            dispatch = connection.execute(
                f"""
                SELECT COUNT(DISTINCT dispatch.customer_id) AS customers
                FROM crm_dispatch_ledger AS dispatch INDEXED BY crm_dispatch_ledger_created
                CROSS JOIN crm_customer_index AS customer ON customer.customer_id=dispatch.customer_id
                WHERE dispatch.del_flag=0 AND dispatch.customer_deleted=0
                  AND dispatch.create_time BETWEEN ? AND ?
                  AND customer.del_flag=0 AND customer.channel_id IN ({placeholders})
                """,
                (*bounds, *scope),
            ).fetchone()
            deals = connection.execute(
                f"""
                SELECT COUNT(DISTINCT deal.customer_id) AS customers,
                       COUNT(DISTINCT deal.deal_id) AS orders,
                       COALESCE(SUM(deal.amount),0) AS amount
                FROM crm_deal_ledger AS deal INDEXED BY crm_deal_ledger_created
                CROSS JOIN crm_customer_index AS customer ON customer.customer_id=deal.customer_id
                WHERE deal.del_flag=0 AND deal.customer_deleted=0 AND deal.is_valid=1
                  AND deal.create_time BETWEEN ? AND ?
                  AND customer.del_flag=0 AND customer.channel_id IN ({placeholders})
                """,
                (*bounds, *scope),
            ).fetchone()
            overlap = connection.execute(
                f"""
                SELECT COUNT(DISTINCT dispatch.customer_id) AS customers
                FROM crm_dispatch_ledger AS dispatch INDEXED BY crm_dispatch_ledger_created
                CROSS JOIN crm_customer_index AS customer ON customer.customer_id=dispatch.customer_id
                INNER JOIN crm_deal_ledger AS deal ON deal.customer_id=dispatch.customer_id
                WHERE dispatch.del_flag=0 AND dispatch.customer_deleted=0
                  AND dispatch.create_time BETWEEN ? AND ?
                  AND customer.del_flag=0
                  AND deal.del_flag=0 AND deal.customer_deleted=0
                  AND customer.channel_id IN ({placeholders})
                  AND deal.create_time BETWEEN ? AND ? AND deal.is_valid=1
                """,
                (*bounds, *scope, *bounds),
            ).fetchone()
        return {
            "dispatch_customers": int(dispatch["customers"] or 0),
            "deal_customers": int(deals["customers"] or 0),
            "deal_amount": round(float(deals["amount"] or 0), 2),
            "deal_orders": int(deals["orders"] or 0),
            "dispatch_deal_customers": int(overlap["customers"] or 0),
        }
