from __future__ import annotations

import re
import unittest
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parents[3]
VISUALIZER = REPO_ROOT / "apps" / "visualizer-3d"
NGINX_TEMPLATE = VISUALIZER / "nginx" / "default.conf.template"

# Both surfaces call the BFF through a same-origin /api/bff proxy: the web
# app's rewrite and stream route on port 3000, nginx on port 3002. One data
# path means a proxy fix or failure shows up on both surfaces alike.


def _bff_location(conf: str) -> str:
    match = re.search(r"location /api/bff/ \{(.*?)\n    \}", conf, re.DOTALL)
    if match is None:
        raise AssertionError("no `location /api/bff/` block in the nginx template")
    return match.group(1)


class NginxProxiesTheBffTest(unittest.TestCase):
    def setUp(self) -> None:
        self.conf = NGINX_TEMPLATE.read_text(encoding="utf-8")

    def test_streams_are_not_buffered(self) -> None:
        self.assertRegex(_bff_location(self.conf), r"proxy_buffering\s+off;")

    def test_upstream_is_resolved_at_request_time(self) -> None:
        # A variable in proxy_pass plus a resolver: nginx starts before the
        # BFF exists and follows a recreated BFF container to its new IP.
        self.assertRegex(self.conf, r"resolver\s+\$\{NGINX_LOCAL_RESOLVERS\}")
        location = _bff_location(self.conf)
        self.assertRegex(location, r'set\s+\$bff_upstream\s+"\$\{BFF_INTERNAL_URL\}";')
        self.assertRegex(location, r"proxy_pass\s+\$bff_upstream;")

    def test_prefix_is_stripped_and_query_kept(self) -> None:
        self.assertIn(r"rewrite ^/api/bff/(.*)$ /$1 break;", _bff_location(self.conf))


class ImageConfigTest(unittest.TestCase):
    def setUp(self) -> None:
        self.dockerfile = (VISUALIZER / "Dockerfile").read_text(encoding="utf-8")

    def test_image_enables_local_resolvers(self) -> None:
        self.assertRegex(self.dockerfile, r"NGINX_ENTRYPOINT_LOCAL_RESOLVERS=1")

    def test_image_defaults_the_bff_upstream(self) -> None:
        self.assertRegex(self.dockerfile, r"BFF_INTERNAL_URL=http://bff:3001")

    def test_no_runtime_config_shim(self) -> None:
        self.assertNotIn("docker-entrypoint", self.dockerfile)
        self.assertFalse((VISUALIZER / "docker-entrypoint.sh").exists())


class SceneUsesOneDataPathTest(unittest.TestCase):
    def test_transport_always_calls_api_bff(self) -> None:
        transport = (VISUALIZER / "public" / "transport.js").read_text(encoding="utf-8")
        self.assertRegex(transport, r'const API_BASE = "/api/bff";')
        self.assertNotIn("__VIZ_CONFIG__", transport)
        self.assertNotIn("location.pathname", transport)

    def test_page_loads_no_config_shim(self) -> None:
        html = (VISUALIZER / "public" / "index.html").read_text(encoding="utf-8")
        self.assertNotIn("config.js", html)


if __name__ == "__main__":
    unittest.main()
