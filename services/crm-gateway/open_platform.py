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
        # Stay below the default 60 rpm and, more importantly, serialise paging.
        with self._rate_lock:
            remaining = 1.05 - (time.monotonic() - self._last_request_at)
            if remaining > 0:
                time.sleep(remaining)
            self._last_request_at = time.monotonic()

    def request(self, method: str, path: str, payload: dict[str, Any] | None = None, raw_query: str = "") -> dict[str, Any]:
        if not path.startswith("/api/open/") or path.endswith("/"):
            raise ValueError("invalid open platform path")
        body = b"" if payload is None else json.dumps(payload, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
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
        self._throttle()
        request = Request(
            f"{self.settings.base_url}{path}" + (f"?{raw_query}" if raw_query else ""),
            data=body if method.upper() not in {"GET", "HEAD"} else None,
            method=method.upper(),
            headers=headers,
        )
        status, response_body, content_type = self.transport(request, 25)
        if status < 200 or status >= 300:
            detail = "OPEN_PLATFORM_REQUEST_FAILED"
            if "application/json" in content_type.lower():
                try:
                    parsed = json.loads(response_body.decode("utf-8"))
                    detail = str(parsed.get("detail") or detail)[:240]
                except (ValueError, UnicodeDecodeError):
                    pass
            if status == 503:
                detail = "OPEN_PLATFORM_DATA_UNAVAILABLE"
            raise OpenPlatformError(status, detail)
        try:
            parsed = json.loads(response_body.decode("utf-8"))
        except (ValueError, UnicodeDecodeError) as error:
            raise OpenPlatformError(502, "OPEN_PLATFORM_INVALID_RESPONSE") from error
        if not isinstance(parsed, dict):
            raise OpenPlatformError(502, "OPEN_PLATFORM_INVALID_RESPONSE")
        # The provider's clock, rather than the container clock, is the
        # incremental-sync watermark.  It is metadata only and never leaves
        # this internal gateway.
        server_time = parsed.get("server_time") or parsed.get("serverTime")
        if server_time is not None:
            self.last_server_time = str(server_time)
        return parsed

    def ping(self) -> dict[str, Any]:
        return self.request("GET", "/api/open/ping")

    def search(self, object_name: str, filters: list[dict[str, Any]] | None = None, properties: list[str] | None = None) -> list[dict[str, Any]]:
        after = "0"
        results: list[dict[str, Any]] = []
        while True:
            payload: dict[str, Any] = {"filters": filters or [], "limit": 200, "after": after}
            if properties:
                payload["properties"] = properties
            response = self.request("POST", f"/api/open/crm/v1/{object_name}/search", payload)
            rows = response.get("results")
            if not isinstance(rows, list):
                raise OpenPlatformError(502, "OPEN_PLATFORM_INVALID_RESULTS")
            results.extend(row for row in rows if isinstance(row, dict))
            after = str(((response.get("paging") or {}).get("next") or {}).get("after") or "")
            if not after:
                return results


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

    def sync_object(self, kind: str, start_date: str | None = None, end_date: str | None = None, update: bool = False) -> int:
        if kind not in OBJECTS:
            raise ValueError("unknown CRM object")
        _, time_field, endpoint = OBJECTS[kind]
        if time_field is None:
            rows = self.client.search(endpoint, properties=OBJECT_PROPERTIES[kind])
            self._upsert(kind, rows)
            return len(rows)
        if not start_date or not end_date:
            raise ValueError("business object sync requires a date range")
        count = 0
        field = "update_time" if update else time_field
        for low, high in day_windows(start_date, end_date):
            if field in {"create_time", "update_time"}:
                value, high_value = f"{low} 00:00:00", f"{high} 23:59:59"
            else:
                value, high_value = low, high
            rows = self.client.search(
                endpoint,
                [{"field": field, "op": "between", "value": value, "high_value": high_value}],
                properties=OBJECT_PROPERTIES[kind],
            )
            self._upsert(kind, rows)
            count += len(rows)
        return count

    def bootstrap(self, end_date: str | None = None) -> dict[str, int]:
        """Resumable full history import.  Run before enabling production read mode."""
        end = end_date or beijing_now().date().isoformat()
        start = self.client.settings.bootstrap_start
        if date.fromisoformat(start) > date.fromisoformat(end):
            raise ValueError("bootstrap start is after end")
        with self._lock:
            self.set_meta("bootstrap_status", "RUNNING")
            totals = {kind: 0 for kind in OBJECTS}
            for kind in ("channels", "projects", "project_types", "organizations", "employees"):
                totals[kind] = self.sync_object(kind)
            for kind in ("customers", "dispatches", "dispatch_items", "deals", "deal_items"):
                totals[kind] = self.sync_object(kind, start, end)
            self.set_meta("bootstrap_status", "COMPLETE")
            self.set_meta("last_incremental_sync", self._sync_watermark())
            self.set_meta("last_incremental_checked_at", datetime.now(timezone.utc).isoformat(timespec="seconds"))
            return totals

    def sync_incremental(self) -> dict[str, int]:
        """Refresh changed rows with a small overlap, using provider server time semantics."""
        if self.meta("bootstrap_status") != "COMPLETE":
            raise MirrorSyncing()
        now = beijing_now()
        previous = self.meta("last_incremental_sync")
        try:
            start = datetime.fromisoformat(previous).date() if previous else now.date() - timedelta(days=1)
        except ValueError:
            start = now.date() - timedelta(days=1)
        start = min(start, now.date())
        totals = {kind: 0 for kind in OBJECTS}
        with self._lock:
            for kind in ("channels", "projects", "project_types", "organizations", "employees"):
                totals[kind] = self.sync_object(kind)
            for kind in ("customers", "dispatches", "dispatch_items", "deals", "deal_items"):
                totals[kind] = self.sync_object(kind, start.isoformat(), now.date().isoformat(), update=True)
            self.set_meta("last_incremental_sync", self._sync_watermark(now))
            self.set_meta("last_incremental_checked_at", datetime.now(timezone.utc).isoformat(timespec="seconds"))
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

    def require_ready(self) -> None:
        if self.meta("bootstrap_status") != "COMPLETE":
            raise MirrorSyncing()
