from __future__ import annotations

import ast
import re
import unittest
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parents[3]
SMOKE = REPO_ROOT / "scripts" / "pg" / "smoke.py"


class SmokeDocsContractTests(unittest.TestCase):
    def test_smoke_sample_output_matches_the_real_check_count(self) -> None:
        """Docs that show a smoke run must state the count smoke.py actually prints.

        The samples show a core stack (`./dev up`). Count the BFF checks and
        the observability list initialized before the conditional web proxy
        check. Visualizer checks are also conditional.
        """
        text = SMOKE.read_text(encoding="utf-8")
        bff_count = len(re.findall(r"^\s+results\.append\(\s*_check\(", text, re.MULTILINE))
        observability = next(
            node
            for node in ast.parse(text).body
            if isinstance(node, ast.FunctionDef) and node.name == "_observability_checks"
        )
        core_checks = next(
            statement.value
            for statement in observability.body
            if isinstance(statement, ast.Assign)
            and any(
                isinstance(target, ast.Name) and target.id == "observability_results"
                for target in statement.targets
            )
        )
        self.assertIsInstance(core_checks, ast.List)
        total = bff_count + len(core_checks.elts)
        for doc in ("README.md", "docs/local-development.md"):
            text = (REPO_ROOT / doc).read_text(encoding="utf-8")
            counts = re.findall(r"All (\d+) smoke checks passed\.", text)
            self.assertTrue(counts, doc)
            self.assertEqual({str(total)}, set(counts), doc)


if __name__ == "__main__":
    unittest.main()
