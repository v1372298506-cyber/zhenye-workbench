"""Bounded HTTPS connection reuse for signed, read-only CRM calls."""
from http.client import HTTPException, HTTPSConnection, RemoteDisconnected
import threading
import time
from urllib.parse import urlsplit
from urllib.request import getproxies, proxy_bypass


class ReadTransportError(RuntimeError):
    pass


class ReadConnectionClosed(ReadTransportError):
    """An idle pooled connection closed before response headers arrived."""


class ReadTransport:
    def __init__(self, origin, host, port, *, max_idle=4, idle_seconds=4):
        self.origin = origin
        self.host = host
        self.port = port
        self.max_idle = max_idle
        self.idle_seconds = idle_seconds
        self._idle = []
        self._lock = threading.Lock()

    @classmethod
    def for_url(cls, base_url):
        url = urlsplit(base_url)
        if url.scheme != "https" or not url.hostname or url.username is not None or url.password is not None:
            return None
        if getproxies().get("https") and not proxy_bypass(url.netloc):
            return None
        return cls(url.netloc, url.hostname, url.port)

    def _take(self, timeout):
        with self._lock:
            now = time.monotonic()
            while self._idle:
                connection, saved = self._idle.pop()
                if now - saved < self.idle_seconds:
                    return connection, True
                connection.close()
        return HTTPSConnection(self.host, self.port, timeout=timeout), False

    def __call__(self, request, timeout):
        if request.host != self.origin:
            raise ReadTransportError()
        connection, reused = self._take(timeout)
        try:
            connection.timeout = timeout
            if connection.sock is not None:
                connection.sock.settimeout(timeout)
            try:
                connection.request(request.method, request.selector, request.data, dict(request.header_items()))
                response = connection.getresponse()
            except (RemoteDisconnected, ConnectionResetError, BrokenPipeError) as error:
                if reused:
                    raise ReadConnectionClosed() from error
                raise
            with response:
                data = response.read()
                result = response.status, data, response.getheader("Content-Type", ""), dict(response.getheaders())
            if connection.sock is not None:
                with self._lock:
                    if len(self._idle) < self.max_idle:
                        self._idle.append((connection, time.monotonic()))
                        connection = None
            return result
        except TimeoutError:
            raise
        except (HTTPException, OSError) as error:
            raise ReadTransportError() from error
        finally:
            if connection is not None:
                connection.close()
