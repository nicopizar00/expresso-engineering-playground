from __future__ import annotations

import unittest
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parents[3]
SCENARIOS = REPO_ROOT / "tests" / "performance" / "k6" / "scenarios"

# HTTP scenarios that confirm a placed order reached the visualization feed.
HTTP_PAIRS = ("http-purchase", "http-orders")


def visualizer_check(name: str) -> str:
    src = (SCENARIOS / name / f"{name}.ts").read_text(encoding="utf-8")
    check = src[src.index('"visualizer ok after order"') :]
    return check[: check.index("},\n    });")]


class VisualizationCheckTests(unittest.TestCase):
    def test_http_visualizer_check_reads_the_scene_recent_orders(self) -> None:
        """`GET /visualization` returns `{ scene }` only; `items[]` is gone."""
        for name in HTTP_PAIRS:
            with self.subTest(scenario=name):
                check = visualizer_check(name)
                self.assertIn('r.json("scene.recentOrders")', check)
                self.assertNotIn('r.json("items")', check)
                self.assertNotIn("viz_order_", check)


if __name__ == "__main__":
    unittest.main()
