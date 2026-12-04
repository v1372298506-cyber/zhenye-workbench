import unittest

from analytics_query import QUALITY_FIELDS, QUALITY_RATED, QUALITY_STARS
from search_query import SearchQueries
from test_analytics_addons import AddonProvider
from test_analytics_query import metric


class QualityProvider(AddonProvider):
    def __init__(self, counts):
        super().__init__()
        self.catalog_metrics.update(QUALITY_FIELDS)
        self.counts = counts

    def response(self, body):
        if set(body["metrics"]) != set(QUALITY_FIELDS):
            return super().response(body)
        result = super().response({**body, "metrics": ["total_customers"]})
        result["rows"][0]["metrics"] = dict(zip(QUALITY_FIELDS, map(metric, self.counts)))
        result["meta"]["current_state_metrics"] = list(QUALITY_FIELDS)
        people = body["filters"].get("employee_ids")
        if people:
            result["meta"]["employee_scope"] = {
                "requested_employees": str(len(people)),
                "basis": "employee_current_channels",
                "dedup": "channel_union",
            }
        return result


class CustomerQualityTest(unittest.TestCase):
    def test_reads_only_the_six_quality_metrics_for_the_requested_employee(self):
        provider = QualityProvider([0, 1, 2, 3, 0, 6])
        reader = SearchQueries(provider, analytics_enabled=True)
        scope = reader.scope("2026-10-13", "2026-10-13", "ZHENYAN", ["1"])

        result = reader.projected_summaries([scope], "customer_quality")[0]["rows"][0]

        self.assertEqual([result[key] for key in QUALITY_STARS], [0, 1, 2, 3, 0])
        self.assertEqual(result[QUALITY_RATED], 6)
        queries = [body for _, path, body in provider.calls if path.endswith("/query")]
        self.assertEqual(len(queries), 1)
        self.assertEqual(set(queries[0]["metrics"]), set(QUALITY_FIELDS))
        self.assertEqual(queries[0]["filters"]["employee_ids"], ["1"])
        self.assertFalse(any("/customers/" in path for _, path, _ in provider.calls))

    def test_distinguishes_zero_from_conflict_and_upstream_unavailability(self):
        for counts, error in (
            ([0, 0, 0, 0, 0, 0], None),
            ([0, 0, 0, 0, 0, 1], "OPEN_PLATFORM_QUERY_STATS_CONFLICT"),
            ([0, 0, 0, 0, 0, 0], "OPEN_PLATFORM_QUERY_STATS_SOURCE_CONFLICT"),
        ):
            with self.subTest(error=error):
                provider = QualityProvider(counts)
                if error and error.endswith("SOURCE_CONFLICT"):
                    def unavailable(response, _body):
                        response["rows"][0]["metrics"][QUALITY_RATED] = {
                            "status": "unavailable", "value": None, "reason": "source_conflict",
                        }
                        return response
                    provider.transform = unavailable
                reader = SearchQueries(provider, analytics_enabled=True)
                scope = reader.scope("2026-10-13", "2026-10-13", "ZHENYAN", [])
                result = reader.projected_summaries([scope], "customer_quality")[0]
                if error:
                    self.assertEqual(result["error"]["detail"], error)
                    self.assertNotIn("rows", result)
                else:
                    self.assertEqual(result["rows"][0][QUALITY_RATED], 0)
