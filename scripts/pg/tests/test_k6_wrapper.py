from __future__ import annotations

import os
import re
import stat
import subprocess
import unittest
from pathlib import Path
from tempfile import TemporaryDirectory

REPO_ROOT = Path(__file__).resolve().parents[3]
WRAPPER = REPO_ROOT / "scripts" / "k6-wrapper.sh"
ENTRYPOINT = REPO_ROOT / "infra" / "docker" / "entrypoint.sh"

FAKE_K6 = """#!/usr/bin/env python3
import os
import sys
from pathlib import Path

Path(os.environ["FAKE_K6_ARGS"]).write_text("\\n".join(sys.argv[1:]), encoding="utf-8")
"""


class K6WrapperTests(unittest.TestCase):
    def _run_wrapper(
        self, args: list[str], *, scenario: str | None, tmp_dir: Path
    ) -> subprocess.CompletedProcess[str]:
        fake_k6 = tmp_dir / "k6"
        fake_k6.write_text(FAKE_K6, encoding="utf-8")
        fake_k6.chmod(fake_k6.stat().st_mode | stat.S_IEXEC)

        captured_args_path = tmp_dir / "captured-args.txt"

        env = dict(os.environ)
        env["PATH"] = f"{tmp_dir}{os.pathsep}{env['PATH']}"
        env["FAKE_K6_ARGS"] = str(captured_args_path)
        if scenario is not None:
            env["SCENARIO"] = scenario
        else:
            env.pop("SCENARIO", None)

        result = subprocess.run(
            ["sh", str(WRAPPER), *args],
            env=env,
            capture_output=True,
            text=True,
        )
        result.captured_args_path = captured_args_path  # type: ignore[attr-defined]
        return result

    def test_run_gets_job_and_run_tags(self) -> None:
        script = "/scripts/scenarios/http-cart/http-cart.js"
        with TemporaryDirectory() as tmp:
            result = self._run_wrapper(
                ["run", script, "--config", "/k6/config.json"],
                scenario=None,
                tmp_dir=Path(tmp),
            )
            self.assertEqual(result.returncode, 0, result.stderr)
            captured = result.captured_args_path.read_text(encoding="utf-8").splitlines()
            self.assertEqual(captured[:4], ["run", "--tag", "punch_job=http-cart", "--tag"])
            self.assertRegex(captured[4], r"^punch_run_id=\d{8}T\d{6}Z-\S{1,6}$")
            self.assertEqual(captured[5:], [script, "--config", "/k6/config.json"])

    def test_scenario_resolved_script_is_tagged_with_its_name(self) -> None:
        with TemporaryDirectory() as tmp:
            result = self._run_wrapper(["run"], scenario="browser-cart", tmp_dir=Path(tmp))
            self.assertEqual(result.returncode, 0, result.stderr)
            captured = result.captured_args_path.read_text(encoding="utf-8").splitlines()
            self.assertIn("punch_job=browser-cart", captured)

    def test_non_run_subcommands_are_untouched(self) -> None:
        for scenario in (None, "browser-cart"):
            with self.subTest(scenario=scenario), TemporaryDirectory() as tmp:
                result = self._run_wrapper(["version"], scenario=scenario, tmp_dir=Path(tmp))
                self.assertEqual(result.returncode, 0, result.stderr)
                captured = result.captured_args_path.read_text(encoding="utf-8").splitlines()
                self.assertEqual(captured, ["version"])

    def test_scenario_replaces_positional_script_arg(self) -> None:
        with TemporaryDirectory() as tmp:
            result = self._run_wrapper(
                ["run", "/scripts/scenarios/ignored/ignored.js"],
                scenario="http-purchase",
                tmp_dir=Path(tmp),
            )
            self.assertEqual(result.returncode, 0, result.stderr)
            captured = result.captured_args_path.read_text(encoding="utf-8").splitlines()
            self.assertEqual(
                captured[:1] + captured[5:],
                ["run", "/scripts/scenarios/http-purchase/http-purchase.js"],
            )

    def test_scenario_http_purchase_maps_to_its_script(self) -> None:
        with TemporaryDirectory() as tmp:
            result = self._run_wrapper(
                ["run", "/scripts/scenarios/ignored/ignored.js"],
                scenario="http-purchase",
                tmp_dir=Path(tmp),
            )
            self.assertEqual(result.returncode, 0, result.stderr)
            captured = result.captured_args_path.read_text(encoding="utf-8").splitlines()
            self.assertEqual(
                captured[:1] + captured[5:],
                ["run", "/scripts/scenarios/http-purchase/http-purchase.js"],
            )

    def test_scenario_browser_purchase_maps_to_its_script(self) -> None:
        with TemporaryDirectory() as tmp:
            result = self._run_wrapper(
                ["run", "/scripts/scenarios/ignored/ignored.js"],
                scenario="browser-purchase",
                tmp_dir=Path(tmp),
            )
            self.assertEqual(result.returncode, 0, result.stderr)
            captured = result.captured_args_path.read_text(encoding="utf-8").splitlines()
            self.assertEqual(
                captured[:1] + captured[5:],
                ["run", "/scripts/scenarios/browser-purchase/browser-purchase.js"],
            )

    def test_scenario_http_cart_maps_to_its_script(self) -> None:
        with TemporaryDirectory() as tmp:
            result = self._run_wrapper(
                ["run", "/scripts/scenarios/ignored/ignored.js"],
                scenario="http-cart",
                tmp_dir=Path(tmp),
            )
            self.assertEqual(result.returncode, 0, result.stderr)
            captured = result.captured_args_path.read_text(encoding="utf-8").splitlines()
            self.assertEqual(
                captured[:1] + captured[5:],
                ["run", "/scripts/scenarios/http-cart/http-cart.js"],
            )

    def test_scenario_browser_cart_maps_to_its_script(self) -> None:
        with TemporaryDirectory() as tmp:
            result = self._run_wrapper(
                ["run", "/scripts/scenarios/ignored/ignored.js"],
                scenario="browser-cart",
                tmp_dir=Path(tmp),
            )
            self.assertEqual(result.returncode, 0, result.stderr)
            captured = result.captured_args_path.read_text(encoding="utf-8").splitlines()
            self.assertEqual(
                captured[:1] + captured[5:],
                ["run", "/scripts/scenarios/browser-cart/browser-cart.js"],
            )

    def test_scenario_http_orders_maps_to_its_script(self) -> None:
        with TemporaryDirectory() as tmp:
            result = self._run_wrapper(
                ["run", "/scripts/scenarios/ignored/ignored.js"],
                scenario="http-orders",
                tmp_dir=Path(tmp),
            )
            self.assertEqual(result.returncode, 0, result.stderr)
            captured = result.captured_args_path.read_text(encoding="utf-8").splitlines()
            self.assertEqual(
                captured[:1] + captured[5:],
                ["run", "/scripts/scenarios/http-orders/http-orders.js"],
            )

    def test_retired_smoke_scenario_is_unknown(self) -> None:
        with TemporaryDirectory() as tmp:
            result = self._run_wrapper([], scenario="smoke", tmp_dir=Path(tmp))
            self.assertNotEqual(result.returncode, 0)
            self.assertIn("unknown SCENARIO", result.stderr)

    def test_no_scenario_keeps_requested_script(self) -> None:
        with TemporaryDirectory() as tmp:
            result = self._run_wrapper(
                ["run", "/scripts/scenarios/http-purchase/http-purchase.js"],
                scenario=None,
                tmp_dir=Path(tmp),
            )
            self.assertEqual(result.returncode, 0, result.stderr)
            captured = result.captured_args_path.read_text(encoding="utf-8").splitlines()
            self.assertEqual(
                captured[:1] + captured[5:],
                ["run", "/scripts/scenarios/http-purchase/http-purchase.js"],
            )

    def test_scenario_with_no_positional_args_defaults_to_run(self) -> None:
        with TemporaryDirectory() as tmp:
            result = self._run_wrapper([], scenario="http-purchase", tmp_dir=Path(tmp))
            self.assertEqual(result.returncode, 0, result.stderr)
            captured = result.captured_args_path.read_text(encoding="utf-8").splitlines()
            self.assertEqual(
                captured[:1] + captured[5:],
                ["run", "/scripts/scenarios/http-purchase/http-purchase.js"],
            )

    def test_unknown_scenario_fails_before_invoking_k6(self) -> None:
        with TemporaryDirectory() as tmp:
            result = self._run_wrapper(
                ["run", "/scripts/scenarios/http-purchase/http-purchase.js"],
                scenario="bogus",
                tmp_dir=Path(tmp),
            )
            self.assertNotEqual(result.returncode, 0)
            self.assertIn("unknown SCENARIO", result.stderr)
            self.assertFalse(result.captured_args_path.exists())

    def test_prints_punch_banner(self) -> None:
        with TemporaryDirectory() as tmp:
            result = self._run_wrapper(
                ["run", "/scripts/scenarios/http-purchase/http-purchase.js"],
                scenario=None,
                tmp_dir=Path(tmp),
            )
            self.assertIn("👊", result.stderr)
            self.assertIn("Punch", result.stderr)

    def test_prints_success_before_launching_k6(self) -> None:
        with TemporaryDirectory() as tmp:
            result = self._run_wrapper(
                ["run", "/scripts/scenarios/http-purchase/http-purchase.js"],
                scenario=None,
                tmp_dir=Path(tmp),
            )
            self.assertIn("✅", result.stderr)

    def test_unknown_scenario_error_uses_error_emoji(self) -> None:
        with TemporaryDirectory() as tmp:
            result = self._run_wrapper(
                ["run", "/scripts/scenarios/http-purchase/http-purchase.js"],
                scenario="bogus",
                tmp_dir=Path(tmp),
            )
            self.assertIn("❌", result.stderr)

    def test_passthrough_without_scenario_prints_info(self) -> None:
        with TemporaryDirectory() as tmp:
            result = self._run_wrapper(
                ["run", "/scripts/scenarios/http-purchase/http-purchase.js"],
                scenario=None,
                tmp_dir=Path(tmp),
            )
            self.assertIn("ℹ️", result.stderr)

    def test_scenario_overriding_explicit_script_warns(self) -> None:
        with TemporaryDirectory() as tmp:
            result = self._run_wrapper(
                ["run", "/scripts/scenarios/ignored/ignored.js"],
                scenario="http-purchase",
                tmp_dir=Path(tmp),
            )
            self.assertIn("⚠️", result.stderr)
            self.assertIn("/scripts/scenarios/ignored/ignored.js", result.stderr)


class K6ComposeContractTests(unittest.TestCase):
    def test_both_runners_prefix_otlp_metrics(self) -> None:
        compose = (REPO_ROOT / "infra/docker/compose.performance.yaml").read_text(
            encoding="utf-8"
        )
        for service in ("k6", "k6-browser"):
            with self.subTest(service=service):
                block = re.search(rf"(?m)^  {service}:\n((?:    .*\n|\n)*)", compose)
                self.assertIsNotNone(block)
                environment = re.search(r"(?m)^    environment:\n((?:      .*\n)+)", block[1])
                self.assertIsNotNone(environment)
                self.assertIn("      K6_OTEL_METRIC_PREFIX: k6_", environment[1].splitlines())


class K6EntrypointTests(unittest.TestCase):
    def test_entrypoint_execs_wrapper_forwarding_all_args(self) -> None:
        contents = ENTRYPOINT.read_text(encoding="utf-8")
        self.assertIn('exec /scripts/k6-wrapper.sh "$@"', contents)


if __name__ == "__main__":
    unittest.main()
