import re
import unittest
from pathlib import Path

K6_ROOT = Path(__file__).resolve().parents[3] / "tests" / "performance" / "k6"
THRESHOLDS = K6_ROOT / "config" / "thresholds.ts"


class LatencyPercentilesContractTests(unittest.TestCase):
    def test_constants_declared_once(self):
        path = K6_ROOT / "config" / "percentiles.ts"
        self.assertTrue(path.is_file(), f"Missing {path.name}")
        source = path.read_text(encoding="utf-8")
        for channel in ("HTTP", "BROWSER"):
            with self.subTest(channel=channel):
                name = f"{channel}_PERCENTILE"
                declarations = re.findall(rf"^export const {name}\b([^\n]*)", source, re.M)
                self.assertEqual(len(declarations), 1)
                value = re.fullmatch(r"\s*=\s*(\d+);\s*", declarations[0])
                self.assertIsNotNone(value)
                self.assertIn(int(value[1]), range(1, 100))

    def test_no_percentile_literals(self):
        for path in (THRESHOLDS, *sorted((K6_ROOT / "scenarios").rglob("*.ts"))):
            with self.subTest(path=path.relative_to(K6_ROOT)):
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
