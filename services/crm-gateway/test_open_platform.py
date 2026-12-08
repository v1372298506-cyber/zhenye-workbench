import hashlib
import json
import unittest
from unittest.mock import patch

from open_platform import OpenPlatformClient, OpenPlatformError, OpenPlatformSettings, canonical_query, canonical_request, safe_provider_error_code
from uvicorn.config import LOGGING_CONFIG


class OpenPlatformProtocolTest(unittest.TestCase):
    def test_timing_logger_uses_uvicorn_info_logger(self):
        self.assertEqual(LOGGING_CONFIG["loggers"]["uvicorn.error"]["level"], "INFO")

    def test_sync_error_code_keeps_only_safe_diagnostics(self):
        self.assertEqual(safe_provider_error_code(OpenPlatformError(503, "OPEN_PLATFORM_DATA_UNAVAILABLE")), "OPEN_PLATFORM_DATA_UNAVAILABLE")
        self.assertEqual(safe_provider_error_code(OpenPlatformError(403, "OPEN_PLATFORM_ACCESS_DENIED")), "OPEN_PLATFORM_ACCESS_DENIED")
        self.assertEqual(safe_provider_error_code(OpenPlatformError(401, "untrusted provider text")), "OPEN_PLATFORM_HTTP_401")

    def test_documented_signature_vector(self):
        canonical = canonical_request("GET", "/api/open/ping", "b=2&a=1", b"", "1758000000000", "abc12345")
        self.assertEqual(canonical.split("\n")[2], "a=1&b=2")
        import hmac
        signature = hmac.new(b"open-platform-test-secret-do-not-use", canonical.encode(), hashlib.sha256).hexdigest()
        self.assertEqual(signature, "f6de5dcd1ca7e78c5a378b6fc6a86eb2b34af12c8a813f0ebd43054e9342f7cd")

    def test_query_order_is_byte_stable(self):
        self.assertEqual(canonical_query("b=2&a=1&a=2&&%61=3"), "%61=3&a=1&a=2&b=2")

    def test_client_signs_exact_json_bytes(self):
        captured = {}

        def transport(request, timeout):
            captured["body"] = request.data
            captured["headers"] = dict(request.headers)
            return 200, b'{"appKey":"test","serverTime":1}', "application/json"

        settings = OpenPlatformSettings("https://example.test", "ak_test", "test-secret", "Workbench-Test/1.0")
        client = OpenPlatformClient(settings, transport)
        self.assertEqual(client.request("POST", "/api/open/crm/v1/customers/search", {"limit": 1}), {"appKey": "test", "serverTime": 1})
        self.assertEqual(captured["body"], b'{"limit":1}')
        self.assertIn("X-open-sign", captured["headers"])

    def test_client_retries_rate_limit_with_new_request(self):
        attempts = []
        def transport(request, timeout):
            attempts.append(request)
            return (429, b'{"detail":"too many requests"}', "application/json", {'retry-after':'0'}) if len(attempts) == 1 else (200, b'{"server_time":"2026-09-27 12:00:00"}', "application/json")
        settings = OpenPlatformSettings("https://example.test", "ak_test", "test-secret", "Workbench-Test/1.0", 0, 1, 0)
        client = OpenPlatformClient(settings, transport)
        self.assertEqual(client.ping()["server_time"], "2026-09-27 12:00:00")
        self.assertEqual(len(attempts), 2)

    def test_retry_after_cools_down_all_paths_without_sleep_or_repeated_transport(self):
        calls=[]
        def transport(request,timeout):
            calls.append(request)
            return 429,b'private provider body','application/json',{'retry-after':'7'}
        settings=OpenPlatformSettings('https://example.test','fake','fake','test',0,5,8)
        client=OpenPlatformClient(settings,transport)
        with patch('open_platform.time.monotonic',return_value=100),patch('open_platform.time.sleep') as sleep:
            with self.assertRaises(OpenPlatformError):client.ping()
            with self.assertRaises(OpenPlatformError):client.request('POST','/api/open/crm/v1/deals/search',{})
            self.assertEqual(len(calls),1);self.assertEqual(client._rate_limited_until,107);sleep.assert_not_called()
        client.transport=lambda request,timeout:(200,b'{"results":[]}','application/json')
        with patch('open_platform.time.monotonic',return_value=108):
            self.assertEqual(client.ping(),{'results':[]})

    def test_malformed_retry_after_uses_safe_penalty_instead_of_bypassing_it(self):
        settings=OpenPlatformSettings('https://example.test','fake','fake','test',0,0,0)
        for value in ('not-a-number','NaN','-1',None):
            client=OpenPlatformClient(settings,lambda request,timeout:(429,b'{}','application/json',{'retry-after':value}))
            with patch('open_platform.time.monotonic',return_value=100):
                with self.assertRaises(OpenPlatformError):client.ping()
                self.assertEqual(client._rate_limited_until,400)

    def test_client_keeps_forbidden_response_private(self):
        def transport(request, timeout):
            return 403, b'{"detail":"forbidden","required_permission":"crm.deals.read"}', "application/json"

        settings = OpenPlatformSettings("https://example.test", "ak_test", "test-secret", "Workbench-Test/1.0", 0, 0, 0)
        client = OpenPlatformClient(settings, transport)
        with self.assertRaises(OpenPlatformError) as context:
            client.ping()
        self.assertEqual(context.exception.detail, "OPEN_PLATFORM_ACCESS_DENIED")
