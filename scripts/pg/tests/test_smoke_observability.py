from __future__ import annotations

import io
import sys
import unittest
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parent.parent.parent))

from pg import smoke  # noqa: E402
from pg.http import HttpError  # noqa: E402


class SmokeObservabilityTests(unittest.TestCase):
    def test_session_hash_matches_the_bff(self):
        self.assertEqual(smoke._session_hash("abc"), "ba7816bf")

    def test_redacted_lines_pass(self):
        smoke._assert_redacted(["cart add session=ba7816bf product=p qty=1"], "abc")

    def test_raw_sid_fails(self):
        with self.assertRaises(HttpError):
            smoke._assert_redacted(["cart add session=abc product=p qty=1"], "abc")

    def test_missing_hashed_line_fails(self):
        with self.assertRaises(HttpError):
            smoke._assert_redacted(["GET /products 200 3ms"], "abc")


class GrafanaDatasourceTests(unittest.TestCase):
    def check_datasources(self, echo: bytes, echo_status: int = 200) -> None:
        grafana = f"http://localhost:{smoke.GRAFANA_PORT}/grafana/api"
        responses = {
            f"{grafana}/datasources/uid/prometheus/health": (200, b'{"status":"OK"}'),
            f"{grafana}/datasources/proxy/uid/tempo/api/echo": (echo_status, echo),
            f"{grafana}/datasources/uid/loki/health": (200, b'{"status":"OK"}'),
        }

        def open_request(request, *, timeout):
            self.assertEqual(request.get_method(), "GET")
            self.assertEqual(request.get_header("Authorization"), "Basic c21va2U6dGVzdA==")
            status, body = responses.pop(request.full_url)
            response = io.BytesIO(body)
            response.status = status
            return response

        env = {"GRAFANA_ADMIN_USER": "smoke", "GRAFANA_ADMIN_PASSWORD": "test"}
        with patch.dict("os.environ", env), patch("urllib.request.urlopen", open_request):
            smoke._grafana_datasource_health(grafana)
        self.assertEqual(responses, {})

    def test_tempo_uses_authenticated_proxy_echo(self):
        self.check_datasources(b" echo\n")

    def test_tempo_rejects_unexpected_echo_body(self):
        with self.assertRaisesRegex(HttpError, "tempo:.*echo"):
            self.check_datasources(b"unexpected")

    def test_tempo_rejects_non_200_echo(self):
        with self.assertRaisesRegex(HttpError, "tempo:.*HTTP 200"):
            self.check_datasources(b"echo", echo_status=201)
