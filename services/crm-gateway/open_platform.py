"""Taoxi Open Platform client and durable read-only CRM mirror.

The workbench never exposes this module or its credentials to browsers.  It
stores only the fields returned by the provider and uses the provider's record
ids as opaque strings, so 64-bit ids are never rounded by JavaScript.
"""
from __future__ import annotations

import hashlib
import hmac
import json
import os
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


class OpenPlatformError(RuntimeError):
    """A sanitized provider error.  It never includes headers or secrets."""

    def __init__(self, status: int, detail: str):
        super().__init__(detail)
        self.status = status
        self.detail = detail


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
    request_interval_seconds: float = 2.5
    retry_max_attempts: int = 6
    retry_base_seconds: float = 8.0
    priority_days: int = 30

    @classmethod
    def from_env(cls) -> "OpenPlatformSettings":
        base_url = os.environ.get("OPEN_PLATFORM_BASE_URL", "https://api.taoxiplan.com").rstrip("/")
        app_key = os.environ.get("OPEN_PLATFORM_APP_KEY", "").strip()
        app_secret = os.environ.get("OPEN_PLATFORM_APP_SECRET", "").strip()
        if not app_key or not app_secret:
            raise OpenPlatformError(503, "OPEN_PLATFORM_NOT_CONFIGURED")
        return cls(
            base_url=base_url,
            app_key=app_key,
            app_secret=app_secret,
            user_agent=os.environ.get("OPEN_PLATFORM_USER_AGENT", "Zhenye-Workbench-CRM/1.0").strip()
            or "Zhenye-Workbench-CRM/1.0",
            bootstrap_start=os.environ.get("OPEN_PLATFORM_BOOTSTRAP_START", "2024-01-01").strip(),
            # The provider has a strict shared rate limit.  A deliberately
            # conservative default is better than a fast initial import that
            # repeatedly stalls every workbench reader.
            request_interval_seconds=max(1.0, float(os.environ.get("OPEN_PLATFORM_REQUEST_INTERVAL_SECONDS", "2.5"))),
            retry_max_attempts=max(0, int(os.environ.get("OPEN_PLATFORM_RETRY_MAX_ATTEMPTS", "6"))),
            retry_base_seconds=max(1.0, float(os.environ.get("OPEN_PLATFORM_RETRY_BASE_SECONDS", "8"))),
            priority_days=max(7, min(90, int(os.environ.get("OPEN_PLATFORM_PRIORITY_DAYS", "30")))),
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
        transport: Callable[[Request, float], tuple[int, bytes, str]] | None = None,
    ):
        self.settings = settings or OpenPlatformSettings.from_env()
        self.transport = transport or self._urlopen
        self._last_request_at = 0.0
        self._rate_lock = threading.Lock()
        self.last_server_time: str | None = None

    @staticmethod
    def _urlopen(request: Request, timeout: float) -> tuple[int, bytes, str]:
        try:
            with urlopen(request, timeout=timeout) as response:
                return response.status, response.read(), response.headers.get("Content-Type", "")
        except HTTPError as error:
            return error.code, error.read(), error.headers.get("Content-Type", "")
        except URLError as error:
            raise OpenPlatformError(503, "OPEN_PLATFORM_UNREACHABLE") from error

    def _throttle(self) -> None:
        # Serialise paging and stay comfortably below the provider's shared
        # rate limit.  This is intentionally lower than the old 60 rpm guess.
        with self._rate_lock:
            remaining = self.settings.request_interval_seconds - (time.monotonic() - self._last_request_at)
            if remaining > 0:
                time.sleep(remaining)
            self._last_request_at = time.monotonic()

    def request(self, method: str, path: str, payload: dict[str, Any] | None = None, raw_query: str = "") -> dict[str, Any]:
        if not path.startswith("/api/open/") or path.endswith("/"):
            raise ValueError("invalid open platform path")
        body = b"" if payload is None else json.dumps(payload, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
        last_error: OpenPlatformError | None = None
        for attempt in range(self.settings.retry_max_attempts + 1):
            self._throttle()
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
            status, response_body, content_type = self.transport(request, 25)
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
            detail = "OPEN_PLATFORM_RATE_LIMITED" if status == 429 else "OPEN_PLATFORM_DATA_UNAVAILABLE" if status == 503 else "OPEN_PLATFORM_REQUEST_FAILED"
            last_error = OpenPlatformError(status, detail)
            if status not in {429, 502, 503} or attempt >= self.settings.retry_max_attempts:
                raise last_error
            time.sleep(min(300.0, self.settings.retry_base_seconds * (2**attempt)))
        raise last_error or OpenPlatformError(503, "OPEN_PLATFORM_REQUEST_FAILED")

    def ping(self) -> dict[str, Any]:
        return self.request("GET", "/api/open/ping")

    def search_page(self, object_name: str, after: str = "0", filters: list[dict[str, Any]] | None = None, properties: list[str] | None = None) -> tuple[list[dict[str, Any]], str | None]:
        payload: dict[str, Any] = {"filters": filters or [], "limit": 200, "after": after}
        if properties:
            payload["properties"] = properties
        response = self.request("POST", f"/api/open/crm/v1/{object_name}/search", payload)
        rows = response.get("results")
        if not isinstance(rows, list):
            raise OpenPlatformError(502, "OPEN_PLATFORM_INVALID_RESULTS")
        next_after = str(((response.get("paging") or {}).get("next") or {}).get("after") or "") or None
        return [row for row in rows if isinstance(row, dict)], next_after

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
    "deal_items": ("item_id", "create_time", "deal-items"),
    "employees": ("crm_employee_id", None, "employees"),
    "channels": ("channel_id", None, "channels"),
    "projects": ("project_id", None, "projects"),
    "project_types": ("type_id", None, "project-types"),
    "organizations": ("org_id", None, "organizations"),
}

# Keep request fields explicit.  Incremental sync is only sound when the
# provider returns update_time together with every record used by aggregates.
OBJECT_PROPERTIES: dict[str, list[str]] = {
    "customers": ["customer_id", "channel_id", "create_time", "customer_type", "update_time"],
    "dispatches": ["dispatch_id", "customer_id", "create_time", "create_by", "org_id", "conversion_status", "update_time"],
    "dispatch_items": ["item_id", "dispatch_id", "customer_id", "data_id", "data_type", "create_time", "update_time"],
    "deals": ["deal_id", "customer_id", "dispatch_id", "org_id", "amount", "deal_status", "transaction_type", "deal_type", "deal_date", "create_time", "update_time"],
    "deal_items": ["item_id", "deal_id", "customer_id", "data_id", "data_type", "amount", "deal_date", "create_time", "update_time"],
    "employees": ["crm_employee_id", "create_time", "managed_channel_ids"],
    "channels": ["channel_id", "channel_name"],
    "projects": ["project_id", "project_name"],
    "project_types": ["type_id", "type_name"],
    "organizations": ["org_id", "org_name"],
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
    """Durable, append/upsert mirror used only inside the CRM gateway container."""

    def __init__(self, client: OpenPlatformClient, path: str | Path | None = None):
        self.client = client
        self.path = Path(path or os.environ.get("OPEN_PLATFORM_MIRROR_PATH", "/app/data/open_platform.sqlite3"))
        self.path.parent.mkdir(parents=True, exist_ok=True)
        self._lock = threading.RLock()
        with self._connection() as connection:
            connection.executescript(
                """
                CREATE TABLE IF NOT EXISTS crm_record (
                  kind TEXT NOT NULL,
                  record_id TEXT NOT NULL,
                  payload TEXT NOT NULL,
                  provider_updated_at TEXT,
                  mirrored_at TEXT NOT NULL,
                  PRIMARY KEY (kind, record_id)
                );
                CREATE TABLE IF NOT EXISTS crm_meta (
                  key TEXT PRIMARY KEY,
                  value TEXT NOT NULL
                );
                """
            )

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

    def records(self, kind: str) -> list[dict[str, Any]]:
        with self._connection() as connection:
            rows = connection.execute("SELECT payload FROM crm_record WHERE kind=?", (kind,)).fetchall()
        return [json.loads(str(row["payload"])) for row in rows]

    def _upsert(self, kind: str, rows: list[dict[str, Any]]) -> None:
        id_field = OBJECTS[kind][0]
        now = beijing_now().isoformat(timespec="seconds")
        values = []
        for row in rows:
            record_id = row.get(id_field)
            if record_id is None:
                continue
            values.append((kind, str(record_id), json.dumps(row, ensure_ascii=False, separators=(",", ":")), str(row.get("update_time") or ""), now))
        if not values:
            return
        with self._connection() as connection:
            connection.executemany(
                """
                INSERT INTO crm_record(kind,record_id,payload,provider_updated_at,mirrored_at)
                VALUES(?,?,?,?,?)
                ON CONFLICT(kind,record_id) DO UPDATE SET
                  payload=CASE WHEN excluded.provider_updated_at >= crm_record.provider_updated_at THEN excluded.payload ELSE crm_record.payload END,
                  provider_updated_at=MAX(crm_record.provider_updated_at,excluded.provider_updated_at),
                  mirrored_at=excluded.mirrored_at
                """,
                values,
            )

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
            self._upsert(kind, rows)
            count += len(rows)
            if not next_after:
                if cursor_key:
                    self.delete_meta(cursor_key)
                if done_key:
                    self.set_meta(done_key, "1")
                return count
            if cursor_key:
                self.set_meta(cursor_key, next_after)
            after = next_after

    def sync_object(
        self,
        kind: str,
        start_date: str | None = None,
        end_date: str | None = None,
        update: bool = False,
        checkpoint_namespace: str | None = None,
    ) -> int:
        if kind not in OBJECTS:
            raise ValueError("unknown CRM object")
        _, time_field, endpoint = OBJECTS[kind]
        if time_field is None:
            return self._sync_page_window(kind, endpoint, [], OBJECT_PROPERTIES[kind], checkpoint_namespace, "all", "all", "all")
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
                [{"field": field, "op": "between", "value": value, "high_value": high_value}],
                OBJECT_PROPERTIES[kind],
                checkpoint_namespace,
                field,
                low,
                high,
            )
        return count

    def bootstrap(self, end_date: str | None = None) -> dict[str, int]:
        """Make the recent operating window usable before historical imports.

        Historical CRM rows are deliberately not a prerequisite for today's
        board.  A separate history job can fill older aggregates later.
        """
        end = end_date or beijing_now().date().isoformat()
        start = self.client.settings.bootstrap_start
        if date.fromisoformat(start) > date.fromisoformat(end):
            raise ValueError("bootstrap start is after end")
        priority_start = max(date.fromisoformat(start), date.fromisoformat(end) - timedelta(days=self.client.settings.priority_days - 1))
        with self._lock:
            self.set_meta("bootstrap_status", "RUNNING")
            self.set_meta("sync_phase", "PRIORITY_WINDOW")
            self.delete_meta("last_sync_error")
            totals = {kind: 0 for kind in OBJECTS}
            try:
                for kind in ("channels", "projects", "project_types", "organizations", "employees"):
                    self.set_meta("sync_current_object", kind)
                    totals[kind] = self.sync_object(kind, checkpoint_namespace="priority:metadata")
                for kind in ("customers", "dispatches", "dispatch_items", "deals", "deal_items"):
                    self.set_meta("sync_current_object", kind)
                    totals[kind] = self.sync_object(kind, priority_start.isoformat(), end, checkpoint_namespace="priority:business")
                self.set_meta("coverage_start", priority_start.isoformat())
                self.set_meta("history_status", "NOT_STARTED")
                self.set_meta("bootstrap_status", "COMPLETE")
                self.set_meta("sync_phase", "INCREMENTAL_READY")
                self.delete_meta("sync_current_object")
                self.set_meta("last_incremental_sync", self._sync_watermark())
                self.set_meta("last_incremental_checked_at", datetime.now(timezone.utc).isoformat(timespec="seconds"))
                return totals
            except OpenPlatformError as error:
                status = "PAUSED_RATE_LIMIT" if error.status == 429 else "PAUSED_ERROR"
                self.set_meta("bootstrap_status", status)
                self.set_meta("sync_phase", status)
                self.set_meta("last_sync_error", "OPEN_PLATFORM_RATE_LIMITED" if error.status == 429 else "OPEN_PLATFORM_SYNC_FAILED")
                self.set_meta("last_sync_failed_at", datetime.now(timezone.utc).isoformat(timespec="seconds"))
                raise

    def sync_history(self, end_date: str | None = None) -> dict[str, int]:
        """Controlled low-priority history import, resumable by page/window."""
        coverage_start = self.meta("coverage_start")
        if not coverage_start:
            raise MirrorSyncing("CRM_PRIORITY_SYNC_REQUIRED")
        start = date.fromisoformat(self.client.settings.bootstrap_start)
        history_end = min(date.fromisoformat(end_date or (date.fromisoformat(coverage_start) - timedelta(days=1)).isoformat()), date.fromisoformat(coverage_start) - timedelta(days=1))
        if history_end < start:
            self.set_meta("history_status", "COMPLETE")
            return {kind: 0 for kind in OBJECTS}
        totals = {kind: 0 for kind in OBJECTS}
        with self._lock:
            self.set_meta("history_status", "RUNNING")
            try:
                for kind in ("customers", "dispatches", "dispatch_items", "deals", "deal_items"):
                    self.set_meta("sync_current_object", kind)
                    totals[kind] = self.sync_object(kind, start.isoformat(), history_end.isoformat(), checkpoint_namespace="history")
                self.set_meta("history_status", "COMPLETE")
                self.delete_meta("sync_current_object")
                return totals
            except OpenPlatformError as error:
                self.set_meta("history_status", "PAUSED_RATE_LIMIT" if error.status == 429 else "PAUSED_ERROR")
                self.set_meta("last_sync_error", "OPEN_PLATFORM_RATE_LIMITED" if error.status == 429 else "OPEN_PLATFORM_SYNC_FAILED")
                self.set_meta("last_sync_failed_at", datetime.now(timezone.utc).isoformat(timespec="seconds"))
                raise

    def sync_incremental(self) -> dict[str, int]:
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
        with self._lock:
            namespace = f"incremental:{previous or start.isoformat()}"
            try:
                for kind in ("channels", "projects", "project_types", "organizations", "employees"):
                    self.set_meta("sync_current_object", kind)
                    totals[kind] = self.sync_object(kind, checkpoint_namespace=namespace)
                for kind in ("customers", "dispatches", "dispatch_items", "deals", "deal_items"):
                    self.set_meta("sync_current_object", kind)
                    totals[kind] = self.sync_object(kind, start.isoformat(), now.date().isoformat(), update=True, checkpoint_namespace=namespace)
                self.set_meta("last_incremental_sync", self._sync_watermark(now))
                self.set_meta("last_incremental_checked_at", datetime.now(timezone.utc).isoformat(timespec="seconds"))
                self.delete_meta("last_sync_error")
                self.delete_meta("sync_current_object")
            except OpenPlatformError as error:
                self.set_meta("last_sync_error", "OPEN_PLATFORM_RATE_LIMITED" if error.status == 429 else "OPEN_PLATFORM_SYNC_FAILED")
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
        coverage_start = self.meta("coverage_start")
        if start_date and coverage_start and start_date < coverage_start:
            raise MirrorSyncing("CRM_HISTORY_SYNCING")
