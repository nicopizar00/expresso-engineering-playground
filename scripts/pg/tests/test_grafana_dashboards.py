import json
import re
import unittest
from pathlib import Path

DASHBOARDS = Path(__file__).resolve().parents[3] / "infra/observability/grafana/dashboards"


def values_for(node, key):
    if isinstance(node, dict):
        for name, value in node.items():
            if name == key:
                yield value
            yield from values_for(value, key)
    elif isinstance(node, list):
        for item in node:
            yield from values_for(item, key)


class GrafanaDashboardTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.dashboards = {
            path.stem: json.loads(path.read_text(encoding="utf-8"))
            for path in DASHBOARDS.glob("*.json")
        }

    def dashboard(self, uid):
        self.assertIn(uid, self.dashboards)
        return self.dashboards[uid]

    def test_dashboards_exist_with_fixed_uids(self):
        self.assertCountEqual(
            [dashboard["uid"] for dashboard in self.dashboards.values()],
            ["expresso-health", "expresso-load"],
        )
        for dashboard in self.dashboards.values():
            self.assertIsNone(dashboard["id"])
            self.assertEqual(dashboard["schemaVersion"], 39)

    def test_every_datasource_ref_uses_a_known_uid(self):
        for name, dashboard in self.dashboards.items():
            for datasource in values_for(dashboard, "datasource"):
                with self.subTest(dashboard=name, datasource=datasource):
                    self.assertIsInstance(datasource, dict)
                    self.assertIn(datasource.get("uid"), {"prometheus", "tempo", "loki"})

    def test_no_query_groups_by_url_or_name(self):
        forbidden = re.compile(r"\bby\s*\([^)]*\b(url|name)\b")
        for dashboard in self.dashboards.values():
            for expr in values_for(dashboard, "expr"):
                self.assertNotRegex(expr, forbidden)

    def test_load_has_job_and_run_variables(self):
        load = self.dashboard("expresso-load")
        names = {variable["name"] for variable in load["templating"]["list"]}
        self.assertTrue({"punch_job", "punch_run_id"} <= names)

    def test_health_never_queries_k6(self):
        for expr in values_for(self.dashboard("expresso-health"), "expr"):
            self.assertNotIn("k6_", expr)

    def test_bff_latency_excludes_health_and_sse(self):
        metric = "http_server_request_duration_seconds_bucket"
        exclusion = 'http_route!~"/health|/visualization/events"'
        for name, dashboard in self.dashboards.items():
            for panel in dashboard["panels"]:
                for expr in values_for(panel, "expr"):
                    if metric in expr:
                        with self.subTest(dashboard=name, panel=panel["title"]):
                            selectors = re.findall(rf"{metric}\{{([^}}]+)\}}", expr)
                            self.assertTrue(selectors)
                            for selector in selectors:
                                self.assertIn(exclusion, selector)

    def test_load_p95_is_in_milliseconds(self):
        load = self.dashboard("expresso-load")
        panels = [panel for panel in load["panels"] if panel["title"] == "p95 latency: k6 vs BFF"]
        self.assertEqual(len(panels), 1)
        panel = panels[0]
        self.assertEqual(panel["fieldConfig"]["defaults"]["unit"], "ms")
        bff = [
            expr
            for expr in values_for(panel, "expr")
            if "http_server_request_duration_seconds_bucket" in expr
        ]
        self.assertEqual(len(bff), 1)
        self.assertRegex(bff[0], r"1000\s*\*\s*histogram_quantile")

    def test_load_errors_by_job_covers_http_and_browser(self):
        load = self.dashboard("expresso-load")
        panels = [panel for panel in load["panels"] if panel["title"] == "Errors by job"]
        self.assertEqual(len(panels), 1)
        expressions = list(values_for(panels[0], "expr"))
        self.assertEqual(len(expressions), 1)
        for suffix in ("_occurred_total", "_total"):
            with self.subTest(suffix=suffix):
                selector = f'__name__=~"k6_(browser_)?http_req_failed{suffix}"'
                self.assertIn(selector, expressions[0])

    def test_recent_bff_traces_exclude_health_probes(self):
        panel = self.panel("expresso-health", "Recent BFF traces")
        self.assertIn(
            'span.http.route != "/health"',
            panel["targets"][0]["query"],
        )

    def test_bff_warning_and_error_stat_describes_empty_results(self):
        panel = self.panel("expresso-health", "BFF warnings and errors")
        self.assertEqual(panel["type"], "stat")
        self.assertEqual(panel["fieldConfig"]["defaults"]["noValue"], "No errors")
        self.assertEqual(panel["targets"][0]["queryType"], "instant")
        self.assertEqual(
            panel["targets"][0]["expr"],
            'sum(count_over_time({service_name="bff"} | severity_text=~"ERROR|WARN" [$__range]))',
        )

    def test_load_iteration_rate_is_a_time_series_by_job(self):
        panel = self.panel("expresso-load", "Iterations per second")
        self.assertEqual(panel["type"], "timeseries")
        self.assertEqual(panel["fieldConfig"]["defaults"]["unit"], "ops")
        target = panel["targets"][0]
        self.assertTrue(target["range"])
        self.assertEqual(
            target["expr"],
            'sum by (punch_job) (rate(k6_iterations_total{service_name="k6",'
            'punch_job=~"$punch_job",punch_run_id=~"$punch_run_id"}[$__rate_interval]))',
        )

    def test_load_iterations_stat_shows_the_selected_run_total(self):
        panel = self.panel("expresso-load", "Iterations")
        self.assertEqual(panel["type"], "stat")
        target = panel["targets"][0]
        self.assertTrue(target["instant"])
        self.assertIn("increase(k6_iterations_total", target["expr"])
        self.assertIn('punch_run_id=~"$punch_run_id"', target["expr"])
        self.assertNotIn("$__range_s", target["expr"])

    def panel(self, dashboard, title):
        panels = [panel for panel in self.dashboard(dashboard)["panels"] if panel["title"] == title]
        self.assertEqual(len(panels), 1, title)
        return panels[0]

    def test_bff_overview_is_gone(self):
        self.assertNotIn("bff-overview", self.dashboards)
