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
import threading
import time
import uuid
from dataclasses import dataclass
from datetime import date, datetime, timedelta, timezone
from typing import Any, Callable
from urllib.error import HTTPError, URLError
from urllib.request import Request, urlopen
from query_observation import record_source
from read_transport import ReadConnectionClosed, ReadTransport, ReadTransportError
from source_pacing import PacingStopped, SourcePacer


_timing_logger = logging.getLogger("uvicorn.error")
STATISTICS_PATHS = frozenset("/api/open/crm/v1/analytics/" + path for path in ("catalog", "query", "query/batch", "people/search"))
PAGED_REPORT_PATHS = frozenset(("/api/open/crm/v1/channels/search", "/api/open/crm/v1/deals/search"))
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
        self._read_transport = None
        if transport is None and self.settings.per_path_pacing:
            self._read_transport = ReadTransport.for_url(self.settings.base_url)
        self.transport = transport or self._transport
        self._last_request_at = 0.0
        self._rate_limited_until = 0.0
        self._statistics_limited_until = 0.0
        self._rate_lock = threading.Lock()
        self._rate_condition = threading.Condition(self._rate_lock)
        self._source_pacer = SourcePacer(
            self.settings.request_interval_seconds, condition=self._rate_condition,
            clock=lambda: time.monotonic(),
            cooldowns=lambda: (self._rate_limited_until, self._statistics_limited_until),
            paged_paths=PAGED_REPORT_PATHS if self._read_transport is not None else ())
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

    def _transport(self, request: Request, timeout: float):
        path = request.selector.partition("?")[0]
        if self._read_transport is not None and request.method == "POST" and path in INDEPENDENT_PACING_PATHS:
            return self._read_transport(request, timeout)
        return self._urlopen(request, timeout)

    def _throttle(self, deadline: float | None = None, statistics: bool = False, path: str = "", *, continuation=False) -> None:
        from query_lifecycle import check_cancelled,current_work
        check_cancelled()
        if self.settings.per_path_pacing:
            try:
                self._last_request_at = self._source_pacer.acquire(
                    path, independent=path in INDEPENDENT_PACING_PATHS,
                    statistics=statistics, deadline=deadline, cancel_check=check_cancelled if current_work.get() is not None else None,
                    continuation=continuation)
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
        cursor = payload.get("after") if isinstance(payload, dict) else None
        continuation = (method.upper() == "POST" and path in PAGED_REPORT_PATHS
                        and isinstance(cursor, str) and cursor.isascii() and cursor.isdigit() and cursor != "0")
        attempt = 0
        retried_connection = False
        while attempt <= self.settings.retry_max_attempts:
            throttling = time.monotonic()
            try:
                self._throttle(deadline, statistics, path, continuation=continuation)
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
            except ReadConnectionClosed as error:
                # The pooled read might have reached CRM. Count recovery as
                # another start and sign it again using the original deadline.
                if retried_connection:
                    raise OpenPlatformError(503, "OPEN_PLATFORM_UNREACHABLE") from error
                retried_connection = True
                continue
            except ReadTransportError as error:
                raise OpenPlatformError(503, "OPEN_PLATFORM_UNREACHABLE") from error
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
            attempt += 1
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
