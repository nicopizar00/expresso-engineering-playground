from __future__ import annotations

import re
import unittest
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parents[3]
VISUALIZER = REPO_ROOT / "apps" / "visualizer-3d"
NGINX_TEMPLATE = VISUALIZER / "nginx" / "default.conf.template"

# The visualizer is an unbundled ES module graph with unhashed file names.
# Without a cache policy a browser caches each module by heuristic and, after
# a rebuild, can run old and new modules together: an old module importing a
# deleted file fails the whole graph and the scene never starts.
NO_CACHE = re.compile(r'add_header\s+Cache-Control\s+"no-cache"\s+always;')


class VisualizerCachePolicyTest(unittest.TestCase):
    def test_nginx_makes_browsers_revalidate_every_file(self) -> None:
        conf = NGINX_TEMPLATE.read_text(encoding="utf-8")
        self.assertRegex(conf, NO_CACHE)

    def test_image_installs_the_nginx_template(self) -> None:
        # The stock nginx entrypoint renders /etc/nginx/templates/*.template
        # into /etc/nginx/conf.d/ at container start.
        dockerfile = (VISUALIZER / "Dockerfile").read_text(encoding="utf-8")
        self.assertIn(
            "COPY nginx/default.conf.template /etc/nginx/templates/default.conf.template",
            dockerfile,
        )


if __name__ == "__main__":
    unittest.main()
