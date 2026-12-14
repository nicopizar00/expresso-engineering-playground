import unittest

from pg.latency import format_latency, latency_of


class LatencyTests(unittest.TestCase):
    def test_reads_new_pair_before_legacy_value(self):
        self.assertEqual(
            latency_of({"latencyPercentile": 75, "latencyMs": None, "p90Ms": 50.2}),
            (75, None),
        )

    def test_formats_percentile_and_duration(self):
        self.assertEqual(
            format_latency({"latencyPercentile": 90, "latencyMs": 123.4}), "p90 123 ms"
        )

    def test_formats_missing_duration_with_percentile(self):
        self.assertEqual(format_latency({"latencyPercentile": 75, "latencyMs": None}), "p75 n/a")

    def test_formats_legacy_duration(self):
        self.assertEqual(format_latency({"p90Ms": 50.2}), "p90 50 ms")

    def test_formats_missing_latency(self):
        self.assertEqual(format_latency({}), "n/a")
