from __future__ import annotations

import os
import subprocess
import sys
import unittest
from io import StringIO
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parent.parent.parent))

from pg import cli, perf  # noqa: E402
from pg.k6runner import execute_k6, run_k6  # noqa: E402
from pg.paths import PERF_OPTIONS_DIR, REPO_ROOT  # noqa: E402
from punch.execution import ExecutionResult  # noqa: E402
from punch.load import DEFAULT_LOAD, QUICK_LOAD  # noqa: E402

FAKE_DOCKER = """#!/usr/bin/env python3
import os
import sys
from pathlib import Path

Path(os.environ["FAKE_DOCKER_ARGS"]).write_text("\\n".join(sys.argv[1:]), encoding="utf-8")
raise SystemExit(int(os.environ.get("FAKE_EXIT_CODE", "0")))
"""


class RunK6Tests(unittest.TestCase):
    def setUp(self) -> None:
        self.temporary_directory = TemporaryDirectory()
        self.root = Path(self.temporary_directory.name)
        self.bin_path = self.root / "bin"
        self.bin_path.mkdir()
        docker = self.bin_path / "docker"
        docker.write_text(FAKE_DOCKER, encoding="utf-8")
        docker.chmod(0o755)
        self.fake_args_path = self.root / "docker-args.txt"
        self.environment_patch = patch.dict(
            os.environ,
            {
                "PATH": f"{self.bin_path}{os.pathsep}{os.environ['PATH']}",
                "FAKE_DOCKER_ARGS": str(self.fake_args_path),
            },
        )
        self.environment_patch.start()
        self.reports_patch = patch("pg.k6runner.PERF_REPORTS_DIR", self.root / "reports")
        self.reports_patch.start()

    def tearDown(self) -> None:
        self.reports_patch.stop()
        self.environment_patch.stop()
        self.temporary_directory.cleanup()

    def fake_docker_args(self) -> list[str]:
        if not self.fake_args_path.exists():
            return []
        return self.fake_args_path.read_text(encoding="utf-8").splitlines()

    def test_run_k6_loads_repository_job_and_delegates_one_compose_run(self) -> None:
        rc = run_k6("http-purchase", extra_env={"IGNORED_SECRET": "no"})
        self.assertEqual(rc, 0)
        args = self.fake_docker_args()
        self.assertEqual(args.count("run"), 2)
        self.assertIn("compose.performance.yaml", " ".join(args))
        self.assertIn("/scripts/scenarios/http-purchase/http-purchase.js", args)
        self.assertNotIn("IGNORED_SECRET=no", args)

    def test_run_k6_passes_the_default_load_to_compose(self) -> None:
        self.assertEqual(run_k6("http-purchase"), 0)
        args = self.fake_docker_args()
        self.assertNotIn("--config", args)
        self.assertNotIn("PUNCH_LOAD", " ".join(args))

    def test_run_k6_rejects_an_unknown_config_before_docker(self) -> None:
        with patch("sys.stdout", StringIO()):
            self.assertEqual(run_k6("http-purchase", ["--config", "no-such-preset"]), 1)
        self.assertFalse(self.fake_args_path.exists())

    def _load_for(self, job: str, args: list[str]):
        with (
            patch("pg.k6runner.execute_job") as execute_mock,
            patch("pg.k6runner.confirm_docker_run", return_value=True),
        ):
            execute_mock.return_value = ExecutionResult(job, (), 0, True, None)
            self.assertEqual(run_k6(job, args), 0)
        return execute_mock.call_args.kwargs["load"]

    def test_no_load_flag_runs_the_default_load(self) -> None:
        self.assertEqual(self._load_for("http-cart", []), DEFAULT_LOAD)

    def test_quick_runs_the_quick_load(self) -> None:
        self.assertEqual(self._load_for("http-cart", ["--quick"]), QUICK_LOAD)

    def test_baseline_runs_the_jobs_baseline(self) -> None:
        load = self._load_for("http-cart", ["--baseline"])
        self.assertEqual(load.config, PERF_OPTIONS_DIR / "baseline/http-cart.json")

    def test_config_custom_path_resolves_from_scripts(self) -> None:
        scripts_dir = Path(__file__).resolve().parent.parent.parent
        previous = Path.cwd()
        os.chdir(scripts_dir)
        try:
            load = self._load_for(
                "http-orders-status", ["--config", "custom/status-regression.json"]
            )
        finally:
            os.chdir(previous)
        self.assertEqual(load.config, PERF_OPTIONS_DIR / "custom/status-regression.json")

    def test_executor_flags_reach_execute_job_as_parameters(self) -> None:
        load = self._load_for(
            "http-cart", ["--executor", "constant-vus", "--vus", "3", "--duration", "30s"]
        )
        self.assertEqual(load.name, "parameters")
        self.assertEqual(load.parameters.executor, "constant-vus")

    def test_stray_flag_fails_before_docker(self) -> None:
        with (
            patch("pg.k6runner.execute_job") as execute_mock,
            patch("sys.stdout", StringIO()) as out,
        ):
            code, result = execute_k6("http-cart", ["--vus", "2", "--rate", "5"])
        self.assertEqual((code, result), (1, None))
        execute_mock.assert_not_called()
        self.assertIn("--rate", out.getvalue())

    def test_quick_with_baseline_is_a_usage_error(self) -> None:
        with patch("sys.stderr", StringIO()), self.assertRaises(SystemExit) as raised:
            execute_k6("http-cart", ["--quick", "--baseline"])
        self.assertEqual(raised.exception.code, 2)

    def test_unknown_job_name_fails_before_docker(self) -> None:
        self.assertEqual(run_k6("missing"), 1)
        self.assertFalse(self.fake_args_path.exists())

    @patch("pg.k6runner.execute_job")
    def test_run_k6_forwards_produce_and_data(self, execute_mock) -> None:
        execute_mock.return_value = ExecutionResult("http-cart", (), 0, True, None)
        with patch("pg.k6runner.confirm_docker_run", return_value=True):
            self.assertEqual(run_k6("http-cart", ["--produce", "carts"]), 0)
        kwargs = execute_mock.call_args.kwargs
        self.assertEqual(kwargs["produce"], ("carts",))
        self.assertEqual(kwargs["data_overrides"], {})
        self.assertEqual(kwargs["producers_of"]("carts"), ("browser-cart", "http-cart"))

    @patch("pg.k6runner.execute_job")
    def test_data_default_skips_an_optional_dataset(self, execute_mock) -> None:
        execute_mock.return_value = ExecutionResult("http-auth-login", (), 0, True, None)
        with patch("pg.k6runner.confirm_docker_run", return_value=True):
            self.assertEqual(run_k6("http-auth-login", ["--data", "owned-orders=default"]), 0)
        self.assertEqual(execute_mock.call_args.kwargs["optional_choices"], {"owned-orders": False})

    @patch("pg.k6runner.confirm_delete_consumed")
    @patch("pg.k6runner.confirm_docker_run", return_value=True)
    @patch("pg.k6runner.execute_job")
    def test_execute_k6_without_interaction_never_prompts(
        self, execute_mock, confirm_run, confirm_delete
    ) -> None:
        result = ExecutionResult("http-purchase", (), 0, True, None)
        execute_mock.return_value = result
        self.assertEqual(execute_k6("http-purchase", interactive=False), (0, result))
        self.assertTrue(confirm_run.call_args.kwargs["assume_yes"])
        confirm_delete.assert_not_called()

    def test_run_k6_rejects_undeclared_produce_before_docker(self) -> None:
        with patch("pg.k6runner.execute_job") as execute_mock:
            self.assertEqual(run_k6("http-orders-status", ["--produce", "carts"]), 1)
        execute_mock.assert_not_called()
        self.assertFalse(self.fake_args_path.exists())

    @patch("pg.k6runner.confirm_docker_run", return_value=True)
    def test_http_orders_missing_carts_fails_before_docker_and_names_producers(
        self, _confirm
    ) -> None:
        out, err = StringIO(), StringIO()
        with patch("sys.stdin", StringIO()), patch("sys.stdout", out), patch(
            "sys.stderr", err
        ), patch("punch.execution._has_data_rows", return_value=False):
            rc = run_k6("http-orders", [])
        self.assertEqual(rc, 1)
        self.assertFalse(self.fake_args_path.exists())
        self.assertIn("browser-cart, http-cart (--produce carts)", out.getvalue() + err.getvalue())

    def _shortfall_output(self, rows: int) -> tuple[str, str]:
        """Run http-orders --quick (5 rows) over a carts file of `rows` rows; return the
        output printed before the Docker confirmation and the whole output."""
        seen: list[str] = []
        out = StringIO()

        def confirm(*_args, **_kwargs) -> bool:
            seen.append(out.getvalue())
            return True

        with (
            patch("pg.k6runner.execute_job") as execute_mock,
            patch("pg.k6runner.confirm_docker_run", side_effect=confirm),
            patch("pg.k6runner.data_row_count", return_value=rows),
            patch("sys.stdout", out),
        ):
            execute_mock.return_value = ExecutionResult("http-orders", (), 0, True, None)
            self.assertEqual(execute_k6("http-orders", ["--quick"])[0], 0)
        return seen[0], out.getvalue()

    def test_load_reading_more_rows_than_a_dataset_holds_warns_before_docker(self) -> None:
        before, _ = self._shortfall_output(3)
        self.assertIn(
            '! http-orders reads "carts" (3 rows) but its quick load reads up to 5; rows repeat',
            before,
        )
        self.assertNotIn("[punch] warning", before)

    def test_enough_or_absent_rows_print_no_shortfall_warning(self) -> None:
        for rows in (5, 0):
            with self.subTest(rows=rows):
                _, output = self._shortfall_output(rows)
                self.assertNotIn("rows repeat", output)

    def test_malformed_job_fails_before_docker(self) -> None:
        (self.root / "malformed.yaml").write_text("not: a-job\n", encoding="utf-8")
        with patch("pg.k6runner.PERF_JOBS_DIR", self.root):
            self.assertEqual(run_k6("malformed"), 1)
        self.assertFalse(self.fake_args_path.exists())

    @patch("pg.k6runner.execute_job")
    def test_punch_owned_failure_without_nonzero_child_exit_returns_one(self, execute_mock) -> None:
        for child_exit_code in (0, None):
            with self.subTest(child_exit_code=child_exit_code):
                execute_mock.return_value = ExecutionResult(
                    job_name="http-purchase",
                    command=(),
                    child_exit_code=child_exit_code,
                    passed=False,
                    failure="job output validation failed",
                )
                self.assertEqual(run_k6("http-purchase"), 1)

    def test_child_exit_code_is_propagated(self) -> None:
        with patch.dict(os.environ, {"FAKE_EXIT_CODE": "23"}):
            self.assertEqual(run_k6("http-purchase"), 23)


class JobRegistryTests(unittest.TestCase):
    def test_registry_matches_the_job_directory(self) -> None:
        from pg.jobs import JOBS
        from pg.paths import PERF_JOBS_DIR

        self.assertEqual(set(JOBS), {p.stem for p in PERF_JOBS_DIR.glob("*.yaml")})

    def test_browser_jobs_default_to_the_web_port(self) -> None:
        from pg.jobs import JOBS
        from pg.paths import BFF_PORT, WEB_PORT

        for name, port in JOBS.items():
            with self.subTest(name=name):
                self.assertEqual(port, WEB_PORT if name.startswith("browser-") else BFF_PORT)

    def test_registry_imports_without_punch_or_yaml(self) -> None:
        """./dev --help must work before Punch's requirements are installed."""
        code = (
            "import sys; sys.modules['yaml'] = None; sys.modules['punch'] = None; "
            "sys.path.insert(0, 'scripts'); import pg.jobs, pg.cli"
        )
        result = subprocess.run(
            [sys.executable, "-c", code], cwd=REPO_ROOT, capture_output=True, text=True
        )
        self.assertEqual(result.returncode, 0, result.stderr)

    @patch("pg.perf.run_k6", return_value=0)
    def test_perf_run_passes_args_and_port(self, run_k6_mock) -> None:
        from pg.jobs import JOBS

        for name, port in JOBS.items():
            with self.subTest(name=name):
                run_k6_mock.reset_mock()
                self.assertEqual(perf.run(name, ["--produce", "carts"]), 0)
                run_k6_mock.assert_called_once_with(name, ["--produce", "carts"], default_port=port)

    @patch("pg.perf.run", return_value=0)
    def test_cli_exposes_exactly_one_perf_command_per_job(self, run_mock) -> None:
        from pg.jobs import JOBS

        perf_commands = {
            c
            for c in cli.COMMANDS
            if c.startswith("perf:")
            and c
            not in (
                "perf:workflow",
                "perf:forms",
                "perf:dispatch",
                "perf:open-report",
                "perf:clean",
            )
        }
        self.assertEqual(perf_commands, {f"perf:{name}" for name in JOBS})
        for name in JOBS:
            run_mock.reset_mock()
            self.assertEqual(cli.COMMANDS[f"perf:{name}"](["--produce", "carts"]), 0)
            run_mock.assert_called_once_with(name, ["--produce", "carts"])


if __name__ == "__main__":
    unittest.main()
