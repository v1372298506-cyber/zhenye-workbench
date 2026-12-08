from http.client import RemoteDisconnected
from unittest import TestCase
from unittest.mock import MagicMock, patch
from urllib.request import Request

from open_platform import OpenPlatformClient, OpenPlatformError, OpenPlatformSettings
from read_transport import ReadConnectionClosed, ReadTransport


class ReadTransportTest(TestCase):
    def test_same_origin_https_connection_is_reused_for_signed_bodies(self):
        body = b'{"after":"10"}'
        request = Request("https://example.test/api/open/crm/v1/channels/search?x=%20",
                          data=body, method="POST", headers={"X-Open-Nonce": "synthetic"})
        conn = MagicMock()
        response = conn.getresponse.return_value
        response.status = 200
        response.read.return_value = b'{"results":[]}'
        response.getheaders.return_value = [("Retry-After", "7")]
        transport = ReadTransport("example.test", "example.test", None)
        with patch("read_transport.HTTPSConnection", return_value=conn) as build:
            self.assertEqual(transport(request, 3)[-1], {"Retry-After": "7"})
            transport(request, 2)
        build.assert_called_once_with("example.test", None, timeout=3)
        self.assertEqual(conn.request.call_count, 2)
        conn.request.assert_called_with("POST", "/api/open/crm/v1/channels/search?x=%20",
                                        body, {"X-open-nonce": "synthetic"})
        self.assertEqual(len(transport._idle), 1)
        conn.sock.settimeout.assert_called_with(2)

    def test_closed_idle_socket_is_discarded(self):
        request = Request("https://example.test/api/open/crm/v1/channels/search", method="POST")
        conn = MagicMock()
        conn.getresponse.side_effect = [MagicMock(), RemoteDisconnected()]
        transport = ReadTransport("example.test", "example.test", None)
        with patch("read_transport.HTTPSConnection", return_value=conn):
            transport(request, 3)
            with self.assertRaises(ReadConnectionClosed):
                transport(request, 3)
        conn.close.assert_called_once()
        self.assertEqual(transport._idle, [])

    def test_configured_proxy_keeps_the_original_transport(self):
        with patch("read_transport.getproxies", return_value={"https":"https://proxy.test"}):
            with patch("read_transport.proxy_bypass", return_value=False):
                self.assertIsNone(ReadTransport.for_url("https://example.test"))

    def test_an_expired_connection_is_closed_before_the_next_read(self):
        request = Request("https://example.test/api/open/crm/v1/channels/search", method="POST")
        old, new = MagicMock(), MagicMock()
        transport = ReadTransport("example.test", "example.test", None, idle_seconds=4)
        with patch("read_transport.HTTPSConnection", side_effect=[old, new]) as build:
            with patch("read_transport.time.monotonic", return_value=100):
                transport(request, 3)
            with patch("read_transport.time.monotonic", return_value=104):
                transport(request, 3)
        self.assertEqual(build.call_count, 2)
        old.close.assert_called_once()
        self.assertEqual(len(transport._idle), 1)

    def test_stale_read_recovery_has_a_new_nonce_and_a_limit(self):
        settings = OpenPlatformSettings("https://example.test", "offline", "offline", "offline", "2024-01-01",
                                        request_interval_seconds=0, retry_max_attempts=0)
        calls = []

        def transport(request, timeout):
            calls.append(request)
            if len(calls) < 3:
                raise ReadConnectionClosed()
            return 200, b'{}', 'application/json'

        client = OpenPlatformClient(settings, transport=transport)
        with self.assertRaises(OpenPlatformError) as error:
            client.request("POST", "/api/open/crm/v1/deals/search", {"after":"10"})
        self.assertEqual(error.exception.detail, "OPEN_PLATFORM_UNREACHABLE")
        self.assertEqual(len(calls), 2)
        self.assertNotEqual(calls[0].get_header("X-open-nonce"), calls[1].get_header("X-open-nonce"))
        self.assertEqual(calls[0].data, calls[1].data)
