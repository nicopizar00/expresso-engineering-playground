"""Trace command diagnostics."""

import io
import unittest
import urllib.error
from contextlib import redirect_stdout
from unittest import mock

from pg import hack


class TraceDiagnosticsTests(unittest.TestCase):
    def test_unreachable_tempo_points_to_status(self):
        output = io.StringIO()
        with (
            mock.patch.object(
                hack.urllib.request, "urlopen", side_effect=urllib.error.URLError("offline")
            ),
            redirect_stdout(output),
        ):
            self.assertEqual(hack.dispatch(["trace", "GET", "/health"]), 1)

        self.assertIn("Tempo is not reachable. Run ./dev status", output.getvalue())
