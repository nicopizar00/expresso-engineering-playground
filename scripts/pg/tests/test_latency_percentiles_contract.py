import json
import re
import unittest
from decimal import Decimal
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parents[3]
K6_ROOT = REPO_ROOT / "tests/performance/k6"
THRESHOLDS = K6_ROOT / "config" / "thresholds.ts"
DASHBOARDS = REPO_ROOT / "infra/observability/grafana/dashboards"


class LatencyPercentilesContractTests(unittest.TestCase):
    def test_constants_declared_once(self):
        self.read_percentiles()

    def read_percentiles(self):
        path = K6_ROOT / "config" / "percentiles.ts"
        self.assertTrue(path.is_file(), f"Missing {path.name}")
        source = path.read_text(encoding="utf-8")
        percentiles = {}
        for channel in ("HTTP", "BROWSER"):
            with self.subTest(channel=channel):
                name = f"{channel}_PERCENTILE"
                declarations = re.findall(rf"^export const {name}\b([^\n]*)", source, re.M)
                self.assertEqual(len(declarations), 1)
                value = re.fullmatch(r"\s*=\s*(\d+);\s*", declarations[0])
                self.assertIsNotNone(value)
                self.assertIn(int(value[1]), range(1, 100))
                percentiles[channel] = int(value[1])
        return percentiles

    def dashboard_panel(self, dashboard, panel_id):
        path = DASHBOARDS / f"{dashboard}.json"
        panels = json.loads(path.read_text(encoding="utf-8"))["panels"]
        matches = [panel for panel in panels if panel["id"] == panel_id]
        self.assertEqual(len(matches), 1, f"{dashboard} panel {panel_id}")
        return matches[0]

    def assert_quantile(self, expr, percentile):
        quantiles = re.findall(r"\bhistogram_quantile\(\s*(\d+(?:\.\d+)?)\s*,", expr)
        self.assertEqual(len(quantiles), 1, expr)
        self.assertEqual(Decimal(quantiles[0]), Decimal(percentile) / 100)

    def test_load_latency_panel_quantiles(self):
        percentiles = self.read_percentiles()
        panel = self.dashboard_panel("expresso-load", 4)
        metrics = {
            "k6_http_req_duration_milliseconds_bucket": "HTTP",
            "k6_browser_http_req_duration_milliseconds_bucket": "BROWSER",
            "http_server_request_duration_seconds_bucket": "HTTP",
        }
        self.assertEqual(len(panel["targets"]), len(metrics), "expresso-load panel 4")
        for metric, channel in metrics.items():
            with self.subTest(dashboard="expresso-load", panel=4, metric=metric):
                expressions = [
                    target["expr"] for target in panel["targets"] if metric in target["expr"]
                ]
                self.assertEqual(len(expressions), 1)
                self.assert_quantile(expressions[0], percentiles[channel])

    def test_load_latency_legends(self):
        percentiles = self.read_percentiles()
        panel = self.dashboard_panel("expresso-load", 4)
        self.assertCountEqual(
            [target["legendFormat"] for target in panel["targets"]],
            [
                f"k6 HTTP p{percentiles['HTTP']}",
                f"k6 browser p{percentiles['BROWSER']}",
                f"BFF p{percentiles['HTTP']}",
            ],
            "expresso-load panel 4",
        )

    def test_health_bff_quantiles_and_titles(self):
        http = self.read_percentiles()["HTTP"]
        for panel_id in (3, 5):
            panel = self.dashboard_panel("expresso-health", panel_id)
            with self.subTest(dashboard="expresso-health", panel=panel_id):
                self.assertEqual(len(panel["targets"]), 1)
                self.assert_quantile(panel["targets"][0]["expr"], http)
            with self.subTest(dashboard="expresso-health", panel=panel_id, field="title"):
                self.assertRegex(panel["title"], rf"\bp{http}\b")

    def test_latency_panel_descriptions(self):
        percentiles = self.read_percentiles()
        http = percentiles["HTTP"]
        for dashboard, panel_id, expected in (
            ("expresso-load", 4, {http, percentiles["BROWSER"]}),
            ("expresso-health", 3, {http}),
            ("expresso-health", 5, {http}),
        ):
            with self.subTest(dashboard=dashboard, panel=panel_id):
                description = self.dashboard_panel(dashboard, panel_id)["description"]
                mentions = re.findall(r"\bp(\d+)\b|\b(\d+)th\b", description, re.I)
                self.assertEqual({int(prefix or ordinal) for prefix, ordinal in mentions}, expected)

    def test_no_percentile_literals(self):
        for path in (
            THRESHOLDS,
            *sorted((K6_ROOT / "scenarios").rglob("*.ts")),
            *sorted((K6_ROOT / "support").glob("*.ts")),
            REPO_ROOT / "vendor/punch/src/tests/support/report.ts",
        ):
            with self.subTest(path=path.relative_to(REPO_ROOT)):
                self.assertNotRegex(path.read_text(encoding="utf-8"), r"\bp\(\d+\)")

    def test_each_scenario_declares_its_channel(self):
        jobs = sorted((K6_ROOT / "jobs").glob("*.yaml"))
        self.assertTrue(jobs)
        for job in jobs:
            with self.subTest(job=job.name):
                spec = job.read_text(encoding="utf-8")
                compose = re.search(r"^  compose:\n((?:^    [^\n]*\n)+)", spec, re.M)
                self.assertIsNotNone(compose)
                service = re.search(r"^    service: (\S+)$", compose[1], re.M)
                self.assertIsNotNone(service)
                self.assertIn(service[1], ("k6", "k6-browser"))
                channel = "browser" if service[1] == "k6-browser" else "http"
                script = re.search(r"^    script: /scripts/(scenarios/\S+)\.js$", spec, re.M)
                self.assertIsNotNone(script)
                source = (K6_ROOT / f"{script[1]}.ts").read_text(encoding="utf-8")
                self.assertIn(f'summaryTrendStatsFor("{channel}")', source)
                self.assertIn(f'channel: "{channel}"', source)
                self.assertIn(f'percentileFor("{channel}")', source)

    def test_http_thresholds_use_the_http_percentile(self):
        source = THRESHOLDS.read_text(encoding="utf-8")
        entries = re.findall(r"http_req_duration:\s*([^\n]+)", source)
        self.assertEqual(len(entries), 5)
        for entry in entries:
            with self.subTest(entry=entry):
                self.assertRegex(entry, r"^\[`\$\{trendStat\(HTTP_PERCENTILE\)\}<\d+`\],$")
