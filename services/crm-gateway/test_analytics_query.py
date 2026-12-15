"""Generated offline v23 contract/boundary fixtures; no external data or secrets."""
import copy
from datetime import datetime
import json
import threading
import time
import unittest
from unittest.mock import patch

import app
from analytics_query import AnalyticsQueries, CONTRACT, FACTS, query, scalar, row_window
from open_platform import BEIJING, OpenPlatformError, STATISTICS_PATHS
from search_query import SearchQueries
from statistics_query import StatisticsQueries
from test_search_query import Provider


def metric(value, amount=False):
    return {"status": "ok", "value": f"{value:.2f}" if amount else str(value), "reason": None}


class AnalyticsProvider(Provider):
    def __init__(self):
        super().__init__()
        self.catalog_status = None
        self.query_status = None
        self.transform = lambda response, body: response
        self.catalog_metrics = set(FACTS)

    def request(self, method, path, payload):
        if "/analytics/" not in path:
            return super().request(method, path, payload)
        self.calls.append((method, path, copy.deepcopy(payload)))
        if path.endswith("/catalog"):
            if self.catalog_status:
                raise OpenPlatformError(self.catalog_status, "OPEN_PLATFORM_ACCESS_DENIED")
            return {"metrics": [{"id": key, "basis_group": "channel_current"} for key in self.catalog_metrics]}
        if self.query_status:
            raise OpenPlatformError(self.query_status, "OPEN_PLATFORM_QUERY_STATS_BUSY")
        if path.endswith("/query/batch"):
            result = {"results": [{"key": item["key"], "status": "ok", "error": None,
                **{key: value for key, value in self.response(item["query"]).items() if key != "meta"},
                "effective_period": item["query"]["period"]} for item in reversed(payload["queries"])],
                "meta": {"contract_version": CONTRACT}}
        else:
            result = self.response(payload)
        return self.wire_fixture(self.transform(result, payload), payload, path)


    def wire_fixture(self, result, payload, path):
        """Emit v2 provider envelopes; response() remains a reusable internal fixture."""
        def item(value, body):
            if not isinstance(value, dict) or not isinstance(value.get("rows"), list):
                return value
            meta = value.get("meta")
            if meta is None:
                full = self.response(body)["meta"]
                meta = {key: val for key, val in full.items() if key in {
                    "basis_group", "consistency", "watermark_status", "data_complete_through", "employee_scope"}}
            if not isinstance(meta, dict):
                return value
            rows = copy.deepcopy(value["rows"])
            for row in rows:
                if not isinstance(row, dict) or not isinstance(row.get("dimensions"), dict):
                    continue
                tenant = next((obj.get("tenant_id") for obj in row["dimensions"].values()
                               if isinstance(obj, dict) and "tenant_id" in obj), "1")
                row["tenant_id"] = tenant
                for obj in row["dimensions"].values():
                    if isinstance(obj, dict):
                        obj.pop("tenant_id", None)
            tenants = sorted({row.get("tenant_id", "1") for row in rows if isinstance(row, dict)}, key=str) or ["1"]
            total = rows[0].get("metrics", {}) if rows and isinstance(rows[0], dict) else {}
            summary = {"total": total, "by_tenant": [{"tenant_id": tenant, "metrics": total} for tenant in tenants]}
            paging = copy.deepcopy(value.get("paging", {}))
            if not body.get("dimensions") and not body.get("granularity"):
                if paging.get("row_count") == 1:
                    paging["row_count"] = 0
                rows = []
            return {**value, "rows": rows, "paging": paging, "summary": None if body.get("page_token") else summary,
                    "meta": {**meta, "effective_tenants": [{"tenant_id": tenant} for tenant in tenants]}}
        if path.endswith("/query/batch"):
            plans = {entry["key"]: entry["query"] for entry in payload["queries"]}
            values = [item(value, plans.get(value.get("key"), {})) for value in result["results"]]
            return {**result, "results": values, "meta": {**result.get("meta", {}),
                    "effective_tenants": [{"tenant_id": "1"}]}}
        return item(result, payload)

    def response(self, body):
        filters = body["filters"]
        selected = set(filters.get("channel_ids", []))
        if "channel_type_ids" in filters:
            selected = {str(row["channel_id"]) for row in self.datasets["channels"] if str(row["channel_type_id"]) in filters["channel_type_ids"]}
        start, end = body["period"]["start"][:10], body["period"]["end"][:10]
        customers = {row["customer_id"]: row for row in self.datasets["customers"] if str(row["channel_id"]) in selected and row["del_flag"] == 0}
        created = {key for key, row in customers.items() if start <= row["create_time"][:10] < end}
        dispatches = [row for row in self.datasets["dispatches"] if row["customer_id"] in customers and row["del_flag"] == 0 and start <= row["create_time"][:10] < end]
        deals = [row for row in self.datasets["deals"] if row["customer_id"] in customers and row["del_flag"] == 0 and start <= row["create_time"][:10] < end and (row.get("deal_status") is None or row["deal_status"] != 2) and row.get("transaction_type") is not None and row["transaction_type"] != 0]
        dispatched = {row["customer_id"] for row in dispatches}
        dealt = {row["customer_id"] for row in deals}
        facts = {"total_customers": len(created), "valid_customers": sum(customers[key]["customer_type"] != 6 for key in created),
            "dispatched_customers": len(dispatched), "filed_dispatched_customers": len(dispatched & created),
            "dispatch_orgs": len({row["org_id"] for row in dispatches if row["org_id"] is not None}),
            "current_channel_deal_customers": len(dealt), "deal_orders": len(deals),
            "deal_orgs": len({row["org_id"] for row in deals if row["org_id"] is not None}),
            "deal_gmv_current_channel": round(sum(row["amount"] for row in deals), 2),
            "dispatched_deal_customers": len(dispatched & dealt)}
        rows = [{"dimensions": {}, "bucket": body["period"], "metrics": {key: metric(facts[key], key == "deal_gmv_current_channel") for key in body["metrics"]}}]
        if body.get("dimensions") == ["dispatch_project"]:
            buckets = {}
            for customer_id in dispatched:
                first = min((row for row in dispatches if row["customer_id"] == customer_id), key=lambda row: (row["create_time"], row["dispatch_id"]))
                items = sorted((row for row in self.datasets["dispatch-items"] if row["dispatch_id"] == first["dispatch_id"] and row["del_flag"] == 0), key=lambda row: (row["create_time"], row["item_id"]))
                identity = str(items[0]["data_id"]) if items else "unmarked"
                project = {"project_id": identity if items else None, "project_name": items[0]["data_name"] if items else None, "unmarked": not bool(items)}
                if identity not in buckets: buckets[identity] = [project, 0]
                buckets[identity][1] += 1
            rows = [{"dimensions": {"dispatch_project": p}, "bucket": body["period"], "metrics": {"dispatched_customers": metric(n)}} for p, n in buckets.values()]
        return {"rows": rows, "paging": {"next_page_token": None, "row_count": len(rows)}, "meta": {
            "contract_version": CONTRACT, "basis_group": "channel_current", "channel_basis": "customer_current",
            "effective_period": body["period"], "consistency": "source_snapshot", "resolved_channel_count": str(len(selected)),
            "watermark_status": "unknown", "data_complete_through": None, "scope_fingerprint": "fixture-scope", "credential_channel_count": "2"}}


class AnalyticsContractTest(unittest.TestCase):
    def reader(self, provider=None):
        return SearchQueries(provider or AnalyticsProvider(), analytics_enabled=True)

    @staticmethod
    def omit_buckets(response, body):
        for item in response.get("results", [response]):
            for row in item.get("rows", []):
                row.pop("bucket", None)
        return response

    def test_real_non_trend_shape_without_bucket_preserves_nonzero_facts_and_brand_scope(self):
        provider = AnalyticsProvider(); provider.transform = self.omit_buckets
        reader = self.reader(provider)
        actual = reader.summary("2026-10-13", "2026-10-13", "ZHENYAN", ["1"])
        self.assertEqual(actual["deal_amount"], .3)
        self.assertEqual(actual["dispatch_customers"], 2)
        self.assertEqual(reader.summary("2026-10-13", "2026-10-13", "YEMEI", ["2"])["total_customers"], 1)
        with self.assertRaises(OpenPlatformError):
            reader.summary("2026-10-13", "2026-10-13", "YEMEI", ["1"])

    def test_verified_refresh_through_window_preserves_single_and_batched_facts(self):
        provider = AnalyticsProvider()
        def verified(response, body):
            if "queries" in body:
                requested = {item["key"]: item["query"] for item in body["queries"]}
                for item in response["results"]:
                    meta = provider.response(requested[item["key"]])["meta"]
                    meta.update(watermark_status="verified_refresh", data_complete_through=item["effective_period"]["end"])
                    item["meta"] = meta
            else:
                response["meta"].update(watermark_status="verified_refresh", data_complete_through=body["period"]["end"])
            return response
        provider.transform = verified
        reader = self.reader(provider)
        args = ("2026-10-13", "2026-10-13")
        self.assertEqual(reader.summary(*args, "ZHENYAN", ["1"])["deal_amount"], .3)
        scopes = [reader.scope(*args, "ZHENYAN", ["1"]), reader.scope(*args, "YEMEI", ["2"])]
        results = reader.summaries(scopes)
        self.assertEqual(results[0]["rows"][0]["deal_amount"], .3)
        self.assertEqual(results[1]["rows"][0]["total_customers"], 1)

    def test_verified_refresh_requires_beijing_timestamp_covering_effective_window(self):
        for cutoff in (None, "2026-10-14T00:00:00", "2026-10-14T00:00:00+00:00", "2026-10-13T23:59:59+08:00"):
            with self.subTest(cutoff=cutoff):
                provider = AnalyticsProvider()
                def verified(response, _body):
                    response["meta"].update(watermark_status="verified_refresh", data_complete_through=cutoff)
                    return response
                provider.transform = verified
                with self.assertRaisesRegex(OpenPlatformError, "OPEN_PLATFORM_QUERY_STATS_INVALID_RESPONSE"):
                    self.reader(provider).summary("2026-10-13", "2026-10-13", "ZHENYAN", ["1"])
                scope = self.reader(provider).scope("2026-10-13", "2026-10-13", "ZHENYAN", ["1"])
                current_only = self.reader(provider).summaries([{**scope, "allow_current_snapshot": True}])[0]
                self.assertIn("error", current_only)

    def test_current_refresh_is_display_only_even_when_strict_scope_shares_the_same_plan(self):
        end = "2026-10-13T18:00:00+08:00"
        cutoff = "2026-10-13T17:56:00+08:00"

        class CurrentProvider(AnalyticsProvider):
            def response(self, body):
                base_body = {**body, "metrics": [name for name in body["metrics"] if name in FACTS]}
                response = super().response(base_body)
                if "first_dispatched_customers" in body["metrics"]:
                    response["rows"][0]["metrics"]["first_dispatched_customers"] = metric(1)
                return response

        provider = CurrentProvider()
        provider.catalog_metrics.add("first_dispatched_customers")
        def verified(response, body):
            if "queries" in body:
                requests = {item["key"]: item["query"] for item in body["queries"]}
                items = response["results"]
            else:
                requests, items = {None: body}, [response]
            for item in items:
                request = requests[item.get("key")]
                effective = {**request["period"], "end": end}
                item["effective_period"] = effective
                item["meta"] = provider.response(request)["meta"]
                item["meta"].update(effective_period=effective, watermark_status="verified_refresh", data_complete_through=cutoff)
                if "queries" in body and "first_dispatched_customers" not in request["metrics"]:
                    item.pop("meta")
                item["rows"][0]["bucket"] = effective
            return response
        provider.transform = verified
        reader = self.reader(provider)
        scope = reader.scope("2026-10-13", "2026-10-13", "ZHENYAN", ["1"])
        display = {**scope, "allow_current_snapshot": True}
        yemei = {**reader.scope("2026-10-13", "2026-10-13", "YEMEI", ["2"]), "allow_current_snapshot": True}
        with patch("analytics_query.beijing_now", return_value=datetime.fromisoformat(end)):
            single = reader.summaries([display])[0]["rows"][0]
            first, strict, second = reader.summaries([display, scope, yemei])
            guidance, warning = reader.projected_summaries([display, scope], "dispatch_goal")
            personal, assessment = reader.projected_summaries([display, scope], "management")
        self.assertEqual(single["dispatch_customers"], 2)
        self.assertEqual(first["rows"][0], single)
        self.assertEqual(second["rows"][0]["total_customers"], 1)
        self.assertEqual(single["data_as_of"], cutoff)
        self.assertIs(single["current_snapshot"], True)
        self.assertEqual(guidance["rows"][0]["first_dispatch_customers"], 1)
        self.assertEqual(guidance["rows"][0]["data_as_of"], cutoff)
        self.assertEqual(personal["rows"][0]["total_customers"], single["total_customers"])
        self.assertEqual(personal["rows"][0]["first_dispatch_customers"], 1)
        self.assertEqual(personal["rows"][0]["data_as_of"], cutoff)
        self.assertNotIn("deal_amount", personal["rows"][0])
        self.assertIn("error", assessment)
        self.assertIn("error", strict)
        self.assertIn("error", warning)
        self.assertFalse(any(path.endswith("/query/batch") for _, path, _ in provider.calls))
        self.assertFalse(any(path.endswith("/dispatches/search") for _, path, _ in provider.calls))

    def test_batch_without_bucket_uses_each_source_window_and_isolates_invalid_item(self):
        provider = AnalyticsProvider()
        def alter(response, body):
            self.omit_buckets(response, body)
            if "queries" in body:
                response["results"][0].pop("effective_period")
            return response
        provider.transform = alter; reader = self.reader(provider)
        scopes = [reader.scope("2026-10-12", "2026-10-13", "ZHENYAN", ["1"]),
                  reader.scope("2026-10-13", "2026-10-13", "YEMEI", ["2"])]
        result = reader.summaries(scopes)
        self.assertEqual(result[0]["rows"][0]["deal_amount"], .3)
        self.assertEqual(result[1]["error"]["detail"], "OPEN_PLATFORM_QUERY_STATS_INVALID_RESPONSE")

    def test_missing_bucket_never_substitutes_request_for_missing_or_truncated_source_window(self):
        for missing in (True, False):
            provider = AnalyticsProvider()
            def alter(response, body):
                self.omit_buckets(response, body)
                if missing: response["meta"].pop("effective_period")
                else: response["meta"]["effective_period"] = {**body["period"], "end": body["period"]["start"]}
                return response
            provider.transform = alter
            with self.subTest(missing=missing), self.assertRaises(OpenPlatformError):
                self.reader(provider).summary("2026-10-13", "2026-10-13", "ZHENYAN", ["1"])

    def test_summary_rejects_null_or_shortened_effective_period(self):
        for bucket in (None, {"start":"2026-10-13T00:00:00+08:00", "end":"2026-10-13T12:00:00+08:00"}):
            provider = AnalyticsProvider()
            def alter(response, body): response["meta"]["effective_period"] = bucket; return response
            provider.transform = alter
            with self.subTest(bucket=bucket), self.assertRaises(OpenPlatformError):
                self.reader(provider).summary("2026-10-13", "2026-10-13", "ZHENYAN", ["1"])

    def test_missing_bucket_does_not_enable_trend_or_rank_and_present_bucket_must_match_cutoff(self):
        requested = query("2026-10-01", "2026-10-31", {"channel_ids":["10"], "include_disabled":True}, ["valid_customers"])
        effective = {**requested["period"], "end":"2026-10-26T12:00:00+08:00"}
        with patch("analytics_query.beijing_now", return_value=datetime(2026,10,26,12,0,0,tzinfo=BEIJING)):
            row_window({}, requested, effective)
            for unsupported in ({**requested, "granularity":"day"}, {**requested, "view":"rank"}):
                with self.subTest(unsupported=unsupported), self.assertRaises(OpenPlatformError):
                    row_window({}, unsupported, effective)
            with self.assertRaises(OpenPlatformError):
                row_window({"bucket":{**effective, "end":"2026-10-26T11:59:59+08:00"}}, requested, effective)

    def test_project_pages_without_bucket_keep_unmarked_total_and_reject_changed_source_window(self):
        provider = AnalyticsProvider(); provider.datasets["dispatch-items"] = []
        provider.transform = self.omit_buckets
        result = self.reader(provider).dispatch_distribution("2026-10-13", "2026-10-13", "ZHENYAN", ["1"])
        self.assertEqual(sum(row["dispatch_customers"] for row in result["dispatch_projects"]), 2)
        self.assertEqual(result["dispatch_projects"][0]["name"], "未标记项目")
        provider = AnalyticsProvider()
        def pages(response, body):
            self.omit_buckets(response, body)
            if body.get("dimensions"):
                response["rows"] = [response["rows"][0 if "page_token" not in body else 1]]
                response["paging"] = {"row_count":1, "next_page_token":"next" if "page_token" not in body else None}
                if "page_token" in body: response["meta"].pop("effective_period")
            return response
        provider.transform = pages
        with self.assertRaises(OpenPlatformError):
            self.reader(provider).dispatch_distribution("2026-10-13", "2026-10-13", "ZHENYAN", ["1"])

    def test_full_facts_stay_aggregated_and_only_rate_reads_scoped_dispatches(self):
        provider = AnalyticsProvider()
        # Include NULL status and a new nonzero transaction enum: do not use old whitelist GMV.
        provider.datasets["deals"][0].update(deal_status=None, transaction_type=9)
        expected = SearchQueries(copy.deepcopy(provider)).summary("2026-10-13", "2026-10-13", "ZHENYAN", ["1"])
        reader = self.reader(provider)
        actual = reader.summary("2026-10-13", "2026-10-13", "ZHENYAN", ["1"])
        for field in FACTS.values(): self.assertEqual(actual[field], expected[field], field)
        self.assertEqual(actual["deal_amount"], .3)
        self.assertFalse(any(path.endswith(f"/{kind}/search") for _, path, _ in provider.calls for kind in ("customers", "deals")))
        customer_reads = [body for _, path, body in provider.calls if path.endswith("/dispatches/search")]
        self.assertEqual(len(customer_reads), 1)
        self.assertEqual(customer_reads[0]["channel_id"], ["10"])
        self.assertEqual(customer_reads[0]["create_time"], ["2026-10-13 00:00:00", "2026-10-13 23:59:59"])
        self.assertEqual(reader.scheduler.active, 0)
        self.assertEqual(reader._flights, {})

    def test_twenty_item_chunks_reordered_keys_and_dedup_preserve_input_order(self):
        provider = AnalyticsProvider(); reader = self.reader(provider)
        scopes = [reader.scope(f"2026-09-{i:02d}", "2026-10-13", "ZHENYAN", ["1"]) for i in range(1, 25)]
        values = reader.summaries(scopes + [scopes[0]])
        self.assertTrue(all(row["rows"][0]["deal_amount"] == .3 for row in values))
        self.assertEqual([len(body["queries"]) for _, path, body in provider.calls if path.endswith("/query/batch")], [20, 4])
        self.assertEqual(sum(path.endswith("/catalog") for _, path, _ in provider.calls), 1)

    def test_valid_leads_only_and_history_keep_requested_windows(self):
        provider = AnalyticsProvider(); reader = self.reader(provider)
        scope = reader.scope("2026-10-13", "2026-10-13", "ZHENYAN", ["1"])
        self.assertEqual(reader.lead_summaries([scope])[0]["rows"][0]["valid_customers"], 1)
        self.assertEqual([body["metrics"] for _, path, body in provider.calls if path.endswith("/query")], [["valid_customers"]])
        provider.calls.clear()
        row = reader.historical_summary("2000-01-01", "2026-10-13", "ZHENYAN", ["1"])
        self.assertEqual(row["dispatch_customers"], 2)
        self.assertEqual(row["deal_amount"], .3)
        self.assertEqual(next(body for _, path, body in provider.calls if path.endswith("/query"))["period"]["start"], "2000-01-01T00:00:00+08:00")

    def test_no_completed_fact_cache_only_permission_metadata(self):
        provider = AnalyticsProvider(); reader = self.reader(provider)
        args = ("2026-10-13", "2026-10-13", "ZHENYAN", ["1"])
        reader.summary(*args); reader.summary(*args)
        self.assertEqual(sum(path.endswith("/query") for _, path, _ in provider.calls), 2)
        self.assertEqual(sum(path.endswith("/catalog") for _, path, _ in provider.calls), 1)
        self.assertIs(reader.analytics._capabilities, True)

    def test_catalog_permission_missing_uses_old_compatible_basis_but_runtime_error_never_rescans(self):
        provider = AnalyticsProvider(); provider.catalog_status = 403
        self.assertEqual(self.reader(provider).summary("2026-10-13", "2026-10-13", "ZHENYAN", ["1"])["deal_amount"], .3)
        self.assertTrue(any(path.endswith("/deals/search") for _, path, _ in provider.calls))
        for status in (403, 429, 503):
            provider = AnalyticsProvider(); provider.query_status = status
            with self.subTest(status=status), self.assertRaises(OpenPlatformError):
                self.reader(provider).summary("2026-10-13", "2026-10-13", "ZHENYAN", ["1"])
            self.assertFalse(any(path.endswith("/deals/search") for _, path, _ in provider.calls))

    def test_unavailable_missing_bad_precision_and_scope_mismatch_are_not_zero(self):
        changes = [lambda r: r["rows"][0]["metrics"].pop("valid_customers"),
            lambda r: r["rows"][0]["metrics"]["valid_customers"].update(status="unavailable", value=None, reason="source_conflict"),
            lambda r: r["rows"][0]["metrics"]["deal_gmv_current_channel"].update(value="0.300"),
            lambda r: r["meta"].update(resolved_channel_count="2"),
            lambda r: r["meta"].update(channel_basis="deal_saved"),
            lambda r: r["rows"][0]["metrics"]["valid_customers"].update(value="3"),
            lambda r: r["paging"].update(next_page_token="more")]
        for change in changes:
            provider = AnalyticsProvider()
            def alter(response, body): change(response); return response
            provider.transform = alter
            with self.subTest(change=change), self.assertRaises(OpenPlatformError):
                self.reader(provider).summary("2026-10-13", "2026-10-13", "ZHENYAN", ["1"])

    def test_brands_disabled_unmanaged_and_invalid_employee_never_widen_scope(self):
        provider = AnalyticsProvider()
        provider.datasets["channels"][0]["enable_flag"] = 0
        reader = self.reader(provider)
        self.assertEqual(reader.summary("2026-10-13", "2026-10-13", "YEMEI", ["2"])["total_customers"], 1)
        self.assertEqual(reader.summary("2026-10-13", "2026-10-13", "ALL", [])["total_customers"], 3)
        with self.assertRaises(OpenPlatformError): reader.summary("2026-10-13", "2026-10-13", "YEMEI", ["1"])
        with self.assertRaises(OpenPlatformError): reader.summary("2026-10-13", "2026-10-13", "ALL", ["999"])
        bodies = [body for _, path, body in provider.calls if path.endswith("/query")]
        self.assertTrue(all(body["filters"]["include_disabled"] for body in bodies))
        self.assertEqual(bodies[-1]["filters"]["channel_ids"], ["10", "20"])

    def test_distribution_keeps_unmarked_denominator_and_never_loads_outcomes(self):
        provider = AnalyticsProvider(); provider.datasets["dispatch-items"] = []
        row = self.reader(provider).dispatch_distribution("2026-10-13", "2026-10-13", "ZHENYAN", ["1"])
        self.assertEqual(row["dispatch_customers"], 2)
        self.assertEqual(row["new_customer_dispatch_customers"], 1)
        self.assertEqual(row["dispatch_projects"][0]["name"], "未标记项目")
        self.assertEqual(row["dispatch_projects"][0]["share"], 100)
        self.assertNotIn("deal_customers", row["dispatch_projects"][0])
        self.assertFalse(any("deals/search" in path or "dispatches/search" in path for _, path, _ in provider.calls))

    def test_distribution_mismatch_or_duplicate_project_is_rejected(self):
        for duplicate in (False, True):
            provider = AnalyticsProvider()
            def alter(response, body):
                if body.get("dimensions"):
                    if duplicate: response["rows"].append(copy.deepcopy(response["rows"][0]))
                    else: response["rows"][0]["metrics"]["dispatched_customers"] = metric(99)
                return response
            provider.transform = alter
            with self.assertRaises(OpenPlatformError): self.reader(provider).dispatch_distribution("2026-10-13", "2026-10-13", "ZHENYAN", ["1"])

    def test_future_end_clamp_is_accepted_but_old_window_cannot_be_truncated(self):
        from analytics_query import window
        now = datetime(2026, 10, 26, 12, 0, 0, tzinfo=BEIJING)
        with patch("analytics_query.beijing_now", return_value=now):
            requested = {"start": "2026-10-01T00:00:00+08:00", "end": "2026-11-01T00:00:00+08:00"}
            window({**requested, "end": "2026-10-26T12:00:00+08:00"}, requested)
            with self.assertRaises(OpenPlatformError): window({**requested, "end": "2026-10-20T12:00:00+08:00"}, requested)

    def test_bad_request_never_reaches_provider_and_long_ids_are_strings(self):
        for filters in ({}, {"channel_ids": []}, {"channel_ids": [1], "include_disabled": True}, {"channel_ids": ["1"], "employee_ids": ["2"], "include_disabled": True}):
            with self.assertRaises(OpenPlatformError): query("2026-10-01", "2026-10-13", filters, ["total_customers"])
        body = query("2024-02-29", "2024-02-29", {"channel_ids": ["9007199254740993123"], "include_disabled": True}, ["valid_customers"])
        self.assertEqual(body["filters"]["channel_ids"], ["9007199254740993123"])
        self.assertEqual(body["period"]["end"], "2024-03-01T00:00:00+08:00")
        for value in (1, None, "-1", "1.0", "9007199254740992", "NaN"):
            with self.assertRaises(OpenPlatformError): scalar({"status": "ok", "value": value, "reason": None})

    def test_configured_reader_enables_v23_and_known_paths_share_statistics_budget(self):
        for path in ("analytics/catalog", "analytics/query", "analytics/query/batch"):
            self.assertIn("/api/open/crm/v1/" + path, STATISTICS_PATHS)
        with patch("search_query.OpenPlatformSettings.from_env") as settings, patch("search_query.replace", return_value=object()), patch("search_query.OpenPlatformClient"):
            self.assertTrue(SearchQueries.configured().analytics_enabled)

    def test_count_only_compatibility_matches_first_dispatch_without_unrelated_dependencies(self):
        provider = AnalyticsProvider(); provider.catalog_status = 403
        provider.fail_kind = 'deals'
        result = self.reader(provider).dispatch_distribution('2026-10-13', '2026-10-13', 'ZHENYAN', ['1'])
        self.assertEqual(result['dispatch_customers'], 2)
        self.assertEqual(result['new_customer_dispatch_customers'], 1)
        self.assertEqual(sum(row['dispatch_customers'] for row in result['dispatch_projects']), 2)
        self.assertFalse(any('/deals/' in path or '/organizations/' in path or '/customers/' in path for _, path, _ in provider.calls))

    def test_paginated_projects_preserve_tokens_and_reject_incomplete_or_repeated_pages(self):
        provider = AnalyticsProvider(); reader = self.reader(provider)
        requests = []
        def pages(response, body):
            if body.get('dimensions'):
                requests.append(copy.deepcopy(body))
                response['rows'] = [response['rows'][0 if 'page_token' not in body else 1]]
                response['paging'] = {'row_count': 1, 'next_page_token': 'fixture-next' if 'page_token' not in body else None}
            return response
        provider.transform = pages
        result = reader.dispatch_distribution('2026-10-13', '2026-10-13', 'ZHENYAN', ['1'])
        self.assertEqual(len(result['dispatch_projects']), 2)
        self.assertEqual({**requests[0], 'page_token': 'fixture-next'}, requests[1])
        provider = AnalyticsProvider()
        def repeating(response, body):
            if body.get('dimensions'): response['paging']['next_page_token'] = 'repeated'
            return response
        provider.transform = repeating
        with self.assertRaises(OpenPlatformError): self.reader(provider).dispatch_distribution('2026-10-13', '2026-10-13', 'ZHENYAN', ['1'])

    def test_large_scope_is_not_split_and_personal_directory_cannot_expand_to_a_category(self):
        from types import SimpleNamespace
        channels = {str(i) for i in range(1, 2002)}
        fake = SimpleNamespace(source=SimpleNamespace(global_scope=False))
        with self.assertRaises(OpenPlatformError): SearchQueries._analytics_channel_filter(fake, channels)
        fake.source.global_scope = True
        fake.channels = [{'channel_id': value, 'channel_type_id': '2000'} for value in channels]
        fake.channel_types = {'2000': {'parent_id': None}}
        self.assertEqual(SearchQueries._analytics_channel_filter(fake, channels), {'channel_type_ids': ['2000'], 'include_disabled': True})

    def test_v27_explicit_channels_above_legacy_limit_preserve_exact_scope(self):
        from types import SimpleNamespace
        from analytics_query import query
        for count in (1001, 2000):
            with self.subTest(count=count):
                channels = {str(i) for i in range(1, count+1)}
                # The explicit scope fits v27. A personal directory must not be
                # expanded to categories, truncated, or split into summed DISTINCTs.
                filters = SearchQueries._analytics_channel_filter(SimpleNamespace(source=SimpleNamespace(global_scope=False)), channels)
                body = query('2026-11-01','2026-11-24',filters,['total_customers','dispatched_customers'])
                self.assertEqual(body['filters']['channel_ids'], sorted(channels,key=int))
                self.assertNotIn('channel_type_ids',body['filters'])
                self.assertEqual(body['period']['end'],'2026-11-25T00:00:00+08:00')

    def test_v27_still_rejects_oversized_personal_scope_and_keeps_old_type_limit(self):
        from types import SimpleNamespace
        from analytics_query import query
        oversized=[str(i) for i in range(1,2002)]
        with self.assertRaises(OpenPlatformError) as error:
            SearchQueries._analytics_channel_filter(SimpleNamespace(source=SimpleNamespace(global_scope=False)),set(oversized))
        self.assertEqual(error.exception.detail,'OPEN_PLATFORM_QUERY_ANALYTICS_SCOPE_LIMIT')
        with self.assertRaises(OpenPlatformError):
            query('2026-11-01','2026-11-24',{'channel_ids':oversized,'include_disabled':True},['total_customers'])
        with self.assertRaises(OpenPlatformError):
            query('2026-11-01','2026-11-24',{'channel_type_ids':oversized[:1001],'include_disabled':True},['total_customers'])

    def test_batch_item_failure_does_not_erase_completed_other_item_or_trigger_a_full_scan(self):
        provider = AnalyticsProvider(); reader = self.reader(provider)
        def fail_one(response, body):
            if 'queries' in body:
                response['results'][0].update(status='error', error={'code':'source_conflict'})
            return response
        provider.transform = fail_one
        scopes = [reader.scope('2026-10-12', '2026-10-13', 'ZHENYAN', ['1']), reader.scope('2026-10-13', '2026-10-13', 'YEMEI', ['2'])]
        result = reader.summaries(scopes)
        self.assertEqual(result[0]['rows'][0]['deal_amount'], .3)
        self.assertIn('error', result[1])
        self.assertFalse(any('/deals/search' in path for _, path, _ in provider.calls))

    def test_large_comparison_keeps_independent_results_in_order_and_limits_each_batch(self):
        from types import SimpleNamespace
        from threading import get_ident
        owner = get_ident()
        calls = []
        def facts(requests, _deadline, *, allow_current_snapshot=False):
            self.assertFalse(allow_current_snapshot)
            self.assertEqual(get_ident(), owner)
            calls.append(requests)
            return [{'tag': value} for value in requests]
        reader = SimpleNamespace(analytics=SimpleNamespace(facts=facts, employee_groups=False))
        plans = list(range(14))
        values, groups = SearchQueries._analytics_scope_facts(reader,'comparison',[],[],plans,None,None)
        self.assertEqual(groups, 0)
        self.assertEqual([item['tag'] for item in values], plans)
        self.assertEqual(list(map(len, calls)), [8, 6])

    def test_internal_distribution_route_authorizes_before_read(self):
        body = app.DeepDiveQuery(date_from="2026-10-01", date_to="2026-10-13", brand="YEMEI", crm_employee_ids=["2"])
        reader = self.reader()
        with patch.object(app, "authorize") as authorize, patch.object(app, "direct_queries", return_value=reader):
            self.assertEqual(app.dispatch_distribution(body, "Bearer fixture")["dispatch_customers"], 0)
            authorize.assert_called_once_with("Bearer fixture")
        with patch.object(app, "authorize", side_effect=app.HTTPException(401)), patch.object(app, "direct_queries") as factory:
            with self.assertRaises(app.HTTPException): app.dispatch_distribution(body, "Bearer fixture")
            factory.assert_not_called()


if __name__ == "__main__": unittest.main()

class MemberProgressCoreSpeedTest(unittest.TestCase):
    def test_core_projection_preserves_numbers_without_scanning_first_dispatch_details(self):
        provider=AnalyticsProvider()
        reader=SearchQueries(provider,analytics_enabled=True)
        scope=reader.scope('2026-10-13','2026-10-13','ZHENYAN',['1'])
        row=reader.projected_summaries([scope],'member_progress_core')[0]['rows'][0]
        self.assertEqual((row['total_customers'],row['valid_customers'],row['dispatch_customers'],row['deal_amount']),(2,1,2,.3))
        self.assertNotIn('first_dispatch_customers',row)
        self.assertFalse(any(path.endswith('/dispatches/search') for _,path,_ in provider.calls))

class SalesCoreSpeedTest(unittest.TestCase):
    def test_sales_totals_use_aggregate_without_dispatch_or_deal_detail_scans(self):
        provider=AnalyticsProvider();reader=SearchQueries(provider,analytics_enabled=True)
        scope=reader.scope('2026-10-13','2026-10-13','ZHENYAN',['1'])
        result=reader.projected_summaries([scope],'sales_core')[0]['rows'][0]
        self.assertEqual((result['deal_customers'],result['deal_orders'],result['deal_amount']),(1,2,.3))
        self.assertFalse(any(path.endswith('/dispatches/search') or path.endswith('/deals/search') for _,path,_ in provider.calls))

class SalesCoreReconciliationTest(unittest.TestCase):
    def test_sales_core_matches_deep_dive_for_same_scope(self):
        provider=AnalyticsProvider();reader=SearchQueries(provider,analytics_enabled=True)
        scope=reader.scope('2026-10-13','2026-10-13','ZHENYAN',['1'])
        core=reader.projected_summaries([scope],'sales_core')[0]['rows'][0]
        details=reader.deep_dive('2026-10-13','2026-10-13','ZHENYAN',['1'])
        self.assertEqual((core['deal_customers'],core['deal_orders'],core['deal_amount']),
                         (details['deal_customers'],details['deal_orders'],details['gmv']))

class SummaryCoreSpeedTest(unittest.TestCase):
    def test_manager_month_summary_uses_aggregate_without_first_dispatch_scan(self):
        provider=AnalyticsProvider();reader=SearchQueries(provider,analytics_enabled=True)
        scope=reader.scope('2026-10-13','2026-10-13','ZHENYAN',['1'])
        result=reader.projected_summaries([scope],'summary_core')[0]['rows'][0]
        self.assertEqual((result['total_customers'],result['valid_customers'],result['dispatch_customers'],result['deal_amount']),(2,1,2,.3))
        self.assertNotIn('first_dispatch_customers',result)
        self.assertFalse(any(path.endswith('/dispatches/search') or path.endswith('/deals/search') for _,path,_ in provider.calls))

class MonthlyPerformanceProjectionTest(unittest.TestCase):
    def test_analytics_monthly_performance_uses_aggregate_without_dispatch_scan(self):
        provider = AnalyticsProvider(); reader = SearchQueries(provider, analytics_enabled=True)
        scope = reader.scope('2026-10-13', '2026-10-13', 'ZHENYAN', ['1'])
        row = reader.projected_summaries([scope], 'performance')[0]['rows'][0]
        self.assertEqual((row['valid_customers'], row['dispatch_customers'], row['deal_amount']), (1, 2, .3))
        self.assertFalse(any(path.endswith('/dispatches/search') for _, path, _ in provider.calls))

    def test_older_provider_keeps_monthly_values_without_first_dispatch_scan(self):
        provider = Provider(); reader = SearchQueries(provider, analytics_enabled=False)
        scope = reader.scope('2026-10-13', '2026-10-13', 'ZHENYAN', ['1'])
        with patch('dispatch_rate.rate_facts', side_effect=AssertionError('unneeded first dispatch scan')):
            row = reader.projected_summaries([scope], 'performance')[0]['rows'][0]
        self.assertEqual((row['valid_customers'], row['dispatch_customers'], row['deal_amount']), (1, 2, .3))
        self.assertNotIn('first_dispatch_customers', row)


class EmployeeBatchIsolationTest(unittest.TestCase):
    def test_a_forbidden_employee_does_not_blank_the_other_team_scopes(self):
        class ProviderWithRestrictedEmployee(AnalyticsProvider):
            def request(self, method, path, payload):
                if path.endswith("/employees/search") and "99" in payload.get("crm_employee_id", []):
                    self.calls.append((method, path, copy.deepcopy(payload)))
                    raise OpenPlatformError(403, "OPEN_PLATFORM_ACCESS_DENIED")
                return super().request(method, path, payload)

        provider = ProviderWithRestrictedEmployee()
        reader = SearchQueries(provider, analytics_enabled=True)
        scopes = [
            reader.scope("2026-10-13", "2026-10-13", "ZHENYAN", ["1"]),
            reader.scope("2026-10-13", "2026-10-13", "YEMEI", ["2", "99"]),
            reader.scope("2026-10-13", "2026-10-13", "YEMEI", ["2"]),
        ]
        results = reader.summaries(scopes)
        self.assertEqual(results[0]["rows"][0]["total_customers"], 2)
        self.assertEqual(results[1]["error"]["detail"], "OPEN_PLATFORM_QUERY_EMPLOYEE_NOT_FOUND")
        self.assertEqual(results[2]["rows"][0]["total_customers"], 1)
        reads = [body["crm_employee_id"] for _, path, body in provider.calls if path.endswith("/employees/search")]
        self.assertEqual(reads[0], ["1", "2", "99"])
        self.assertTrue(all(reads))
        self.assertLessEqual(len(reads), 5)

        isolated = reader.summaries([scopes[1]])
        self.assertEqual(isolated[0]["error"]["detail"], "OPEN_PLATFORM_ACCESS_DENIED")
        self.assertEqual(sum(path.endswith("/employees/search") for _,path,_ in provider.calls),len(reads)+1)
