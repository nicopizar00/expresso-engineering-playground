from __future__ import annotations

import sys
import tempfile
import unittest
from pathlib import Path
from typing import Dict, Tuple

sys.path.insert(0, str(Path(__file__).resolve().parent.parent.parent))

from pg.smoke import _scene_file_mismatches  # noqa: E402

BASE = "http://localhost:3002/"
NO_CACHE = {"Cache-Control": "no-cache"}

Response = Tuple[int, Dict[str, str], bytes]


class SceneFileMismatchTests(unittest.TestCase):
    def setUp(self) -> None:
        self._tmp = tempfile.TemporaryDirectory()
        self.root = Path(self._tmp.name)
        (self.root / "layout").mkdir()
        (self.root / "index.html").write_bytes(b"<html></html>")
        (self.root / "layout" / "render.js").write_bytes(b"export {};")
        # The server answers each URL with the bytes on disk unless a test
        # overrides it.
        self.served: Dict[str, Response] = {
            BASE + "index.html": (200, NO_CACHE, b"<html></html>"),
            BASE + "layout/render.js": (200, NO_CACHE, b"export {};"),
        }

    def tearDown(self) -> None:
        self._tmp.cleanup()

    def fetch(self, url: str) -> Response:
        return self.served.get(url, (404, {}, b""))

    def mismatches(self) -> list:
        return _scene_file_mismatches(BASE, self.root, self.fetch)

    def test_matching_files_report_nothing(self) -> None:
        self.assertEqual(self.mismatches(), [])

    def test_changed_bytes_are_reported(self) -> None:
        self.served[BASE + "layout/render.js"] = (200, NO_CACHE, b"export const old = 1;")
        self.assertEqual(self.mismatches(), ["layout/render.js differs"])

    def test_missing_file_reports_its_status(self) -> None:
        del self.served[BASE + "index.html"]
        self.assertEqual(self.mismatches(), ["index.html HTTP 404"])

    def test_file_without_no_cache_is_reported(self) -> None:
        self.served[BASE + "index.html"] = (200, {}, b"<html></html>")
        self.assertEqual(self.mismatches(), ["index.html no Cache-Control: no-cache"])

    def test_header_names_are_case_insensitive(self) -> None:
        # The Next.js proxy lower-cases response header names.
        self.served[BASE + "index.html"] = (200, {"cache-control": "no-cache"}, b"<html></html>")
        self.assertEqual(self.mismatches(), [])

    def test_dotfiles_are_not_compared(self) -> None:
        (self.root / ".DS_Store").write_bytes(b"\x00")
        self.assertEqual(self.mismatches(), [])


if __name__ == "__main__":
    unittest.main()
