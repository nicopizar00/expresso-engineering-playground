from __future__ import annotations

import argparse
import dataclasses
import json
import os
import sys
import unittest
from io import StringIO
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parent.parent.parent))

from pg import cli, perf_workflow  # noqa: E402
from pg.paths import PERF_JOBS_DIR, PERF_OPTIONS_DIR  # noqa: E402
from pg.perf_spec import (  # noqa: E402
    AUTO,
    BASELINE,
    CUSTOM,
    DEFAULT,
    PARAMETERS,
    PRESET,
    QUICK,
    StepRequest,
    spec_document,
)
from pg.perf_workflow import (  # noqa: E402
    MAX_BROWSER_VUS,
    RUNNER_WARNING,
    _load_owner,
    parse_steps,
    plan_workflow,
    render_summary,
    request_from_arguments,
    run_workflow,
    shapes,
    write_evidence,
)
from punch.catalog import load_catalog  # noqa: E402
from punch.execution import DatasetResult, ExecutionResult  # noqa: E402
from punch.job import SummaryOutput  # noqa: E402
from punch.load import (  # noqa: E402
    DEFAULT_LOAD,
    QUICK_LOAD,
    LoadError,
    add_load_arguments,
    peak_vus,
)

CATALOG = load_catalog(PERF_JOBS_DIR)


def plan(*items: str):
    return plan_workflow(parse_steps(items), CATALOG)


class PlanTests(unittest.TestCase):
    def test_a_step_defaults_to_auto(self) -> None:
        self.assertEqual(
            parse_steps(["http-cart", "http-orders:5-vu-5m"]),
            [StepRequest("http-cart"), StepRequest("http-orders", PRESET, "5-vu-5m")],
        )

    def test_a_named_load_suffix_becomes_its_mode(self) -> None:
        self.assertEqual(
            parse_steps(["a:default", "b:quick", "c:baseline", "d:auto", "e:", "f:1-iteration"]),
            [
                StepRequest("a", DEFAULT),
                StepRequest("b", QUICK),
                StepRequest("c", BASELINE),
                StepRequest("d"),
                StepRequest("e"),
                StepRequest("f", PRESET, "1-iteration"),
            ],
        )

    def test_auto_sizes_a_writer_for_the_step_that_reads_its_data(self) -> None:
        result = plan("http-cart", "http-orders:5-vu-5m")
        self.assertEqual(result.errors, [])
        cart, orders = result.steps
        self.assertEqual((cart.sizing.iterations, cart.sizing.vus), (1569, 7))
        self.assertEqual(cart.sized_for, 2)
        self.assertEqual(cart.load, cart.sizing.load)
        self.assertEqual(cart.produce, ["carts"])
        self.assertEqual(orders.reads, {"carts": 1})
        self.assertEqual(orders.produce, [])
        preset = (PERF_OPTIONS_DIR / "5-vu-5m.json").resolve()
        self.assertEqual(orders.run_args(), ["--config", str(preset)])
        self.assertEqual(orders.label(), "5-vu-5m")

    def test_baseline_last_step_sizes_http_cart_without_writing_json(self) -> None:
        result = plan_workflow(
            [StepRequest("http-cart"), StepRequest("http-orders", BASELINE)], CATALOG
        )
        self.assertEqual(result.errors, [])
        first, orders = result.steps
        # http-orders' baseline: 1 iteration/s for 2m = 120 rows; +15% margin = 138.
        self.assertEqual((first.sizing.rows_needed, first.sizing.iterations), (120, 138))
        self.assertEqual(
            first.run_args()[:8],
            [
                "--executor",
                "shared-iterations",
                "--vus",
                "1",
                "--iterations",
                "138",
                "--max-duration",
                "300s",
            ],
        )
        self.assertEqual(first.run_args()[8:], ["--produce", "carts"])
        self.assertEqual(orders.run_args(), ["--baseline"])

    def test_ramping_targets_are_sized(self) -> None:
        for parameters in (
            {"executor": "ramping-vus", "startVUs": "0", "stages": "30s:5,1m:5"},
            {"executor": "ramping-arrival-rate", "stages": "1m:2", "preAllocatedVUs": "2"},
        ):
            with self.subTest(executor=parameters["executor"]):
                result = plan_workflow(
                    [
                        StepRequest("http-cart"),
                        StepRequest("http-orders", PARAMETERS, parameters=parameters),
                    ],
                    CATALOG,
                )
                self.assertEqual(result.errors, [])
                self.assertIsNotNone(result.steps[0].sizing)
                self.assertEqual(
                    result.steps[1].run_args()[:2], ["--executor", parameters["executor"]]
                )

    def test_sizing_off_baselines_warn_about_rows(self) -> None:
        result = plan_workflow(
            [StepRequest("browser-cart", BASELINE), StepRequest("http-orders", BASELINE)], CATALOG
        )
        self.assertEqual(result.errors, [])
        self.assertTrue(any("10" in w and "120" in w for w in result.warnings), result.warnings)
        self.assertIn(
            "browser-cart (baseline) writes 10 rows but http-orders (baseline) reads 120 rows",
            result.warnings,
        )

    def test_browser_quick_needs_no_browser_preset(self) -> None:
        result = plan_workflow(
            [StepRequest("browser-cart", QUICK), StepRequest("http-orders", QUICK)], CATALOG
        )
        self.assertEqual(result.errors, [])
        self.assertEqual(result.steps[0].load, QUICK_LOAD)
        self.assertEqual(result.steps[0].run_args()[0], "--quick")

    def test_browser_parameters_over_the_cap_fail(self) -> None:
        result = plan_workflow(
            [
                StepRequest(
                    "browser-cart",
                    PARAMETERS,
                    parameters={"executor": "constant-vus", "vus": 5, "duration": "1m"},
                ),
                StepRequest("http-orders", QUICK),
            ],
            CATALOG,
        )
        self.assertTrue(any("cap is 4" in e for e in result.errors), result.errors)
        self.assertEqual(
            result.errors,
            [
                "step 1 browser-cart: parameters: constant-vus: 5 VUs for 1m runs up to 5 "
                "browser VUs; the cap is 4"
            ],
        )

    def test_invalid_parameters_are_a_plan_error(self) -> None:
        result = plan_workflow(
            [StepRequest("http-purchase", PARAMETERS, parameters={"executor": "constant-vus"})],
            CATALOG,
        )
        self.assertEqual(len(result.errors), 1)
        self.assertRegex(
            result.errors[0], r"^step 1 http-purchase: constant-vus requires --duration"
        )
        unknown = plan_workflow(
            [
                StepRequest(
                    "http-purchase",
                    PARAMETERS,
                    parameters={"executor": "constant-vus", "duration": "1m", "rate": 2},
                )
            ],
            CATALOG,
        )
        self.assertRegex(unknown.errors[0], r"^step 1 http-purchase: --rate does not apply")

    def test_sizing_resolves_from_the_last_step_back(self) -> None:
        result = plan("http-cart", "http-orders", "http-orders-status:1-iteration")
        self.assertEqual(result.errors, [])
        cart, orders, status = result.steps
        # status reads 1 row; orders adds its 15% margin; cart sizes for that.
        self.assertEqual(orders.sizing.iterations, 2)
        self.assertEqual(cart.sizing.iterations, 3)
        self.assertEqual(cart.sizing.rows_needed, 2)
        self.assertEqual(orders.produce, ["orders"])
        self.assertEqual(status.reads, {"orders": 2})

    def test_auto_step_with_nothing_to_size_runs_default(self) -> None:
        [purchase] = plan("http-purchase").steps
        self.assertIsNone(purchase.sizing)
        self.assertEqual(purchase.load, DEFAULT_LOAD)
        self.assertEqual(purchase.run_args(), [])
        self.assertEqual(
            purchase.label(),
            "auto: default: per-vu-iterations: 1 iteration on each of 1 VU (max 10m)",
        )

    def test_a_named_load_resolves_for_its_own_job(self) -> None:
        [default] = plan("http-purchase:default").steps
        self.assertEqual(default.load, DEFAULT_LOAD)
        self.assertEqual(default.run_args(), [])
        [baseline] = plan("http-purchase:baseline").steps
        self.assertEqual(baseline.load.name, "baseline")
        self.assertEqual(baseline.load.config, CATALOG.jobs["http-purchase"].k6_baseline.resolve())
        self.assertEqual(baseline.run_args(), ["--baseline"])
        self.assertTrue(baseline.label().startswith("baseline http-purchase.json: ramping-vus"))

    def test_a_reader_without_an_earlier_writer_is_rejected_naming_producers(self) -> None:
        result = plan("http-orders", "http-cart")
        self.assertEqual(
            result.errors,
            [
                "step 1 http-orders reads carts; no earlier step writes it. "
                "Put browser-cart or http-cart before step 1"
            ],
        )

    def test_a_gap_is_rejected_and_trailing_empty_steps_are_dropped(self) -> None:
        gap = plan("http-cart", "none", "http-orders")
        self.assertIn(
            "step 2 is empty but step 3 is set; fill steps from step 1 without gaps", gap.errors
        )
        trailing = plan("http-purchase", "none", "none:5-vu-5m", "none:quick", "none")
        self.assertEqual(trailing.errors, [])
        self.assertEqual([step.name for step in trailing.steps], ["http-purchase"])
        self.assertEqual(
            trailing.warnings,
            [
                "step 3 is empty; its load 5-vu-5m is ignored",
                "step 4 is empty; its load quick is ignored",
            ],
        )

    def test_an_empty_workflow_unknown_job_or_unknown_load_is_rejected(self) -> None:
        self.assertEqual(plan("none").errors, ["no job selected; step 1 needs one"])
        self.assertRegex(plan("http-carts").errors[0], r"^step 1: unknown job 'http-carts'")
        self.assertRegex(
            plan("http-cart:9-vu-1h").errors[0],
            r"^step 1 http-cart: unknown load '9-vu-1h'; use one of: auto, default, quick, "
            r"baseline, 1-iteration, ",
        )

    def test_preset_on_a_browser_step_uses_the_browser_twin(self) -> None:
        [cart] = plan("browser-cart:1-iteration").steps
        twin = (PERF_OPTIONS_DIR / "1-iteration-browser.json").resolve()
        self.assertEqual(cart.load.config, twin)
        self.assertEqual(cart.run_args(), ["--config", str(twin)])
        self.assertEqual(cart.label(), "1-iteration-browser")

    def test_a_browser_step_without_a_browser_preset_twin_is_rejected(self) -> None:
        self.assertEqual(
            plan("browser-cart:5-vu-5m").errors,
            [
                "step 1 browser-cart: a browser job has no 5-vu-5m preset; "
                "use one of: 1-iteration, 5-iterations"
            ],
        )

    def test_a_sized_browser_step_runs_shared_iterations_within_the_cap(self) -> None:
        result = plan("browser-cart", "http-orders:1-vu-5m")
        self.assertEqual(result.errors, [])
        cart, _orders = result.steps
        self.assertLessEqual(cart.sizing.vus, MAX_BROWSER_VUS)
        # The script's loadOptions adds the Chromium option to the parameters scenario.
        self.assertEqual(cart.load.parameters.executor, "shared-iterations")
        self.assertEqual(cart.run_args()[:2], ["--executor", "shared-iterations"])

    def test_a_sized_browser_step_over_the_cap_is_rejected(self) -> None:
        result = plan("browser-purchase", "http-orders-status:5-vu-5m")
        self.assertEqual(len(result.errors), 1)
        self.assertEqual(
            result.errors[0],
            "step 1 browser-purchase: sized for step 2 http-orders-status at "
            "5-vu-5m, it needs 81 browser VUs; the cap is 4. Pick a smaller load "
            "for step 2 http-orders-status",
        )

    def test_a_browser_producer_over_the_cap_names_the_step_whose_load_sets_its_size(self) -> None:
        # Step 2 is auto and sized for step 3, so only step 3's load can shrink step 1.
        result = plan("browser-cart", "http-orders", "http-orders-status:1-vu-5m")
        self.assertEqual(
            result.errors,
            [
                "step 1 browser-cart: sized for step 2 http-orders at auto: sized for step 3 "
                "(575 iterations, 3 VUs), it needs 7 browser VUs; the cap is 4. Pick a smaller "
                "load for step 3 http-orders-status"
            ],
        )

    def test_the_latest_writer_wins_and_only_read_data_is_produced(self) -> None:
        result = plan("http-cart", "browser-cart", "http-orders", "http-orders")
        first, second, third, fourth = result.steps
        self.assertEqual(first.produce, [])
        self.assertIsNone(first.sizing)
        self.assertEqual(second.produce, ["carts"])
        self.assertEqual(second.sized_for, 3)
        self.assertEqual((third.reads, fourth.reads), ({"carts": 2}, {"carts": 2}))
        self.assertEqual(
            result.warnings, ["steps 3 and 4 read carts from step 2; its rows are reused"]
        )

    def test_an_optional_dataset_comes_from_the_workflow_or_the_built_in_default(self) -> None:
        [login] = plan("http-auth-login").steps
        self.assertEqual(login.defaults, ["owned-orders"])
        self.assertEqual(login.run_args(), ["--data", "owned-orders=default"])

        registered, login, _hot = plan(
            "http-purchase-registered", "http-auth-login", "http-me-hot-status:1-iteration"
        ).steps
        self.assertEqual(login.reads, {"owned-orders": 1})
        self.assertEqual(login.defaults, [])
        self.assertEqual(registered.produce, ["owned-orders"])
        self.assertEqual(registered.sized_for, 2)
        self.assertEqual(login.produce, ["auth-tokens"])

    def test_shapes_are_auto_the_named_loads_and_the_non_browser_presets(self) -> None:
        presets = {path.stem for path in PERF_OPTIONS_DIR.glob("*.json")}
        self.assertEqual(shapes()[:4], (AUTO, DEFAULT, QUICK, BASELINE))
        self.assertEqual(
            set(shapes()[4:]), {stem for stem in presets if not stem.endswith("-browser")}
        )


STATUS_REGRESSION = "custom/status-regression.json"


class LoadTests(unittest.TestCase):
    def setUp(self) -> None:
        self.temporary_directory = TemporaryDirectory()
        self.options = Path(self.temporary_directory.name)
        (self.options / "custom").mkdir()

    def tearDown(self) -> None:
        self.temporary_directory.cleanup()

    def custom(self, name: str, config) -> str:
        path = self.options / "custom" / name
        path.write_text(config if isinstance(config, str) else json.dumps(config), encoding="utf-8")
        return f"custom/{name}"

    def test_a_custom_reader_config_sizes_the_earlier_auto_producers(self) -> None:
        result = plan_workflow(
            [
                StepRequest("http-cart"),
                StepRequest("http-orders"),
                StepRequest("http-orders-status", CUSTOM, STATUS_REGRESSION),
            ],
            CATALOG,
        )
        self.assertEqual(result.errors, [])
        cart, orders, status = result.steps
        # 2 VUs x 10 per-VU iterations = 20 rows; +15% margin = 23; cart: 23 x 1.15 -> 27.
        self.assertEqual((orders.sizing.iterations, orders.sized_for), (23, 3))
        self.assertEqual(cart.sizing.iterations, 27)
        self.assertEqual(status.request.mode, CUSTOM)
        self.assertEqual(status.load.name, "config")
        self.assertEqual(status.label(), f"custom: {STATUS_REGRESSION}")
        self.assertEqual(
            status.run_args(),
            ["--config", str((PERF_OPTIONS_DIR / STATUS_REGRESSION).resolve())],
        )
        self.assertEqual(result.requested, ["http-cart", "http-orders", "http-orders-status"])

    def test_the_load_owner_walks_past_an_auto_reader_that_could_not_be_sized(self) -> None:
        # Two scenarios cannot be sized for, so step 2 runs default; step 3's
        # load is still the only one a target-only form can change.
        two = self.custom(
            "two.json",
            {
                "scenarios": {
                    "a": {"executor": "shared-iterations", "vus": 1, "iterations": 5},
                    "b": {"executor": "shared-iterations", "vus": 1, "iterations": 5},
                }
            },
        )
        result = plan_workflow(
            [
                StepRequest("browser-cart"),
                StepRequest("http-orders"),
                StepRequest("http-orders-status", CUSTOM, two),
            ],
            CATALOG,
            self.options,
        )
        cart, orders, status = result.steps
        self.assertIsNone(orders.sizing)
        self.assertEqual(orders.load, DEFAULT_LOAD)
        [warning] = [w for w in result.warnings if w.startswith("step 2 http-orders")]
        self.assertRegex(
            warning, r"^step 2 http-orders: not sized for step 3 \(.*\); it runs default$"
        )
        self.assertEqual(cart.sized_for, 2)
        by_number = {step.number: step for step in result.steps}
        self.assertIs(_load_owner(orders, by_number), status)

    def test_an_unsafe_or_invalid_custom_config_is_a_plan_error(self) -> None:
        escape = plan_workflow(
            [StepRequest("http-cart", CUSTOM, "../x.json")], CATALOG, self.options
        )
        self.assertEqual(
            escape.errors, ["step 1 http-cart: custom config '../x.json' must not contain '..'"]
        )
        broken = self.custom("broken.json", "{nope")
        invalid = plan_workflow([StepRequest("http-cart", CUSTOM, broken)], CATALOG, self.options)
        self.assertRegex(invalid.errors[0], r"^step 1 http-cart: could not read k6 config ")
        array = self.custom("array.json", [])
        not_object = plan_workflow([StepRequest("http-cart", CUSTOM, array)], CATALOG, self.options)
        self.assertRegex(not_object.errors[0], r"must be a JSON object$")

    def test_a_custom_browser_config_over_the_cap_is_rejected(self) -> None:
        big = self.custom(
            "big.json",
            {
                "scenarios": {
                    "default": {
                        "executor": "shared-iterations",
                        "vus": 6,
                        "iterations": 6,
                        "options": {"browser": {"type": "chromium"}},
                    }
                }
            },
        )
        result = plan_workflow([StepRequest("browser-cart", CUSTOM, big)], CATALOG, self.options)
        self.assertEqual(
            result.errors,
            [
                f"step 1 browser-cart: custom: {big} runs up to 6 browser VUs; "
                f"the cap is {MAX_BROWSER_VUS}"
            ],
        )

    def test_a_ramping_custom_browser_config_over_the_cap_is_rejected_with_its_peak(self) -> None:
        ramping = self.custom(
            "ramp.json",
            {
                "scenarios": {
                    "default": {
                        "executor": "ramping-vus",
                        "startVUs": 1,
                        "stages": [
                            {"duration": "30s", "target": 3},
                            {"duration": "30s", "target": 8},
                        ],
                        "options": {"browser": {"type": "chromium"}},
                    }
                }
            },
        )
        result = plan_workflow(
            [StepRequest("browser-purchase", CUSTOM, ramping)], CATALOG, self.options
        )
        self.assertEqual(len(result.errors), 1)
        self.assertIn("runs up to 8 browser VUs; the cap is 4", result.errors[0])

    def test_a_custom_browser_config_without_chromium_options_is_rejected(self) -> None:
        cases = {
            "flat.json": {"vus": 2, "iterations": 4},
            "stages.json": {"stages": [{"duration": "1m", "target": 2}]},
            "bare.json": {
                "scenarios": {
                    "default": {
                        "executor": "shared-iterations",
                        "vus": 1,
                        "iterations": 1,
                    }
                }
            },
            "mixed.json": {
                "scenarios": {
                    "a": {
                        "executor": "shared-iterations",
                        "vus": 1,
                        "iterations": 1,
                        "options": {"browser": {"type": "chromium"}},
                    },
                    "b": {"executor": "shared-iterations", "vus": 1, "iterations": 1},
                }
            },
        }
        for name, config in cases.items():
            with self.subTest(config=name):
                path = self.custom(name, config)
                result = plan_workflow(
                    [StepRequest("browser-cart", CUSTOM, path)], CATALOG, self.options
                )
                self.assertEqual(
                    result.errors,
                    [
                        f"step 1 browser-cart: custom: {path} must set options.browser.type on "
                        "every scenario; see tests/performance/k6/options/1-iteration-browser.json"
                    ],
                )

    def test_a_browser_config_whose_peak_cannot_be_calculated_is_rejected(self) -> None:
        odd = self.custom(
            "odd.json",
            {
                "scenarios": {
                    "default": {
                        "executor": "externally-controlled",
                        "options": {"browser": {"type": "chromium"}},
                    }
                }
            },
        )
        result = plan_workflow([StepRequest("browser-cart", CUSTOM, odd)], CATALOG, self.options)
        self.assertEqual(len(result.errors), 1)
        self.assertIn("cannot tell how many browser VUs", result.errors[0])
        self.assertIn("uses executor 'externally-controlled'", result.errors[0])

    def test_a_protocol_step_is_never_checked_against_the_browser_cap(self) -> None:
        big = self.custom("big-http.json", {"vus": 50, "duration": "1m"})
        self.assertEqual(
            plan_workflow(
                [StepRequest("http-purchase", CUSTOM, big)], CATALOG, self.options
            ).errors,
            [],
        )

    def test_an_unknown_preset_from_a_spec_is_rejected_like_an_unknown_load(self) -> None:
        for value in ("auto", "quick", "1-iteration-browser"):
            with self.subTest(value=value):
                result = plan_workflow([StepRequest("http-cart", PRESET, value)], CATALOG)
                self.assertRegex(result.errors[0], rf"^step 1 http-cart: unknown load '{value}'")


class RequestFromArgumentsTests(unittest.TestCase):
    def request(self, *flags: str, options_dir: Path = PERF_OPTIONS_DIR):
        parser = argparse.ArgumentParser()
        add_load_arguments(parser)
        return request_from_arguments(parser.parse_args(list(flags)), "http-orders", options_dir)

    def test_each_load_flag_becomes_the_step_request(self) -> None:
        cases = [
            ((), None),
            (("--quick",), StepRequest("http-orders", QUICK)),
            (("--baseline",), StepRequest("http-orders", BASELINE)),
            (("--config", "default"), StepRequest("http-orders", DEFAULT)),
            (("--config", "quick"), StepRequest("http-orders", QUICK)),
            (("--config", "5-vu-5m"), StepRequest("http-orders", PRESET, "5-vu-5m")),
            (
                ("--config", STATUS_REGRESSION),
                StepRequest("http-orders", CUSTOM, STATUS_REGRESSION),
            ),
            (
                ("--config", str((PERF_OPTIONS_DIR / STATUS_REGRESSION).resolve())),
                StepRequest("http-orders", CUSTOM, STATUS_REGRESSION),
            ),
            (
                ("--executor", "constant-vus", "--vus", "5", "--duration", "2m"),
                StepRequest(
                    "http-orders",
                    PARAMETERS,
                    parameters={"executor": "constant-vus", "vus": "5", "duration": "2m"},
                ),
            ),
        ]
        for flags, expected in cases:
            with self.subTest(flags=flags):
                self.assertEqual(self.request(*flags), expected)

    def test_a_value_flag_without_an_executor_is_an_error(self) -> None:
        with self.assertRaisesRegex(LoadError, r"^--vus requires --executor$"):
            self.request("--vus", "5")


class PeakVusTests(unittest.TestCase):
    """The browser cap reads Punch's peak_vus; these pin the counts it relies on."""

    def test_peak_vus_per_executor_and_shortcut(self) -> None:
        cases = [
            ({}, 1),
            ({"vus": 3, "duration": "1m"}, 3),
            ({"iterations": 9}, 1),
            ({"vus": 2, "stages": [{"duration": "1m", "target": 6}]}, 6),
            ({"scenarios": {"a": {"executor": "shared-iterations", "vus": 2, "iterations": 4}}}, 2),
            ({"scenarios": {"a": {"executor": "per-vu-iterations", "iterations": 4}}}, 1),
            ({"scenarios": {"a": {"executor": "constant-vus", "vus": 4, "duration": "1m"}}}, 4),
            (
                {
                    "scenarios": {
                        "a": {
                            "executor": "ramping-vus",
                            "stages": [{"duration": "1m", "target": 0}],
                        }
                    }
                },
                1,
            ),
            (
                {
                    "scenarios": {
                        "a": {
                            "executor": "constant-arrival-rate",
                            "preAllocatedVUs": 2,
                            "maxVUs": 7,
                        }
                    }
                },
                7,
            ),
            ({"scenarios": {"a": {"executor": "ramping-arrival-rate", "preAllocatedVUs": 3}}}, 3),
            (
                {
                    "scenarios": {
                        "a": {"executor": "constant-vus", "vus": 2, "duration": "1m"},
                        "b": {"executor": "shared-iterations", "vus": 3, "iterations": 3},
                    }
                },
                5,
            ),
        ]
        for config, expected in cases:
            with self.subTest(config=config):
                self.assertEqual(peak_vus(config), expected)

    def test_unreadable_vu_counts_raise(self) -> None:
        for config in (
            {"vus": True},
            {"vus": "4"},
            {"scenarios": {}},
            {"scenarios": {"a": "x"}},
            {"scenarios": {"a": {"executor": "ramping-vus"}}},
            {"scenarios": {"a": {"executor": "constant-arrival-rate"}}},
            {"stages": []},
        ):
            with self.subTest(config=config):
                with self.assertRaises(LoadError):
                    peak_vus(config)


def _result(name: str, passed: bool, rows: dict | None = None, path: Path = Path("x.csv")):
    return ExecutionResult(
        job_name=name,
        command=(),
        child_exit_code=0 if passed else 99,
        passed=passed,
        failure=None if passed else "Docker Compose exited with code 99",
        datasets=tuple(
            DatasetResult(dataset, path, count, passed) for dataset, count in (rows or {}).items()
        ),
    )


class RunTests(unittest.TestCase):
    def setUp(self) -> None:
        self.temporary_directory = TemporaryDirectory()
        self.reports = Path(self.temporary_directory.name) / "workflow"
        self.out = patch("sys.stdout", StringIO())
        self.out.start()

    def tearDown(self) -> None:
        self.out.stop()
        self.temporary_directory.cleanup()

    def evidence(self) -> dict:
        return json.loads((self.reports / "workflow.json").read_text(encoding="utf-8"))

    @patch("pg.perf_workflow.execute_k6")
    def test_steps_run_in_order_with_their_arguments_and_stop_at_the_first_failure(
        self, execute
    ) -> None:
        execute.side_effect = [
            (0, _result("http-cart", True, {"carts": 3})),
            (99, _result("http-orders", False, {"orders": 0})),
        ]
        workflow = plan("http-cart", "http-orders", "http-orders-status:1-iteration")

        self.assertEqual(run_workflow(workflow, self.reports), 99)

        self.assertEqual([c.args[0] for c in execute.call_args_list], ["http-cart", "http-orders"])
        cart_args = execute.call_args_list[0].args[1]
        self.assertEqual(
            cart_args,
            [
                "--executor",
                "shared-iterations",
                "--vus",
                "1",
                "--iterations",
                "3",
                "--max-duration",
                "300s",
                "--produce",
                "carts",
            ],
        )
        self.assertEqual(list(self.reports.glob("*.k6-config.json")), [])
        self.assertFalse(execute.call_args_list[0].kwargs["interactive"])

        evidence = self.evidence()
        self.assertFalse(evidence["passed"])
        self.assertEqual(
            [step["status"] for step in evidence["steps"]], ["passed", "failed", "skipped"]
        )
        self.assertEqual(evidence["steps"][0]["rows"], {"carts": 3})
        self.assertEqual(evidence["steps"][0]["sizing"]["producedRows"], {"carts": 3})
        self.assertEqual(
            [(step["request"], step["load"]["name"]) for step in evidence["steps"]],
            [("auto", "parameters"), ("auto", "parameters"), ("preset", "config")],
        )
        for step in evidence["steps"]:
            self.assertNotIn("shape", step)
            self.assertNotIn("k6Config", step)
        self.assertEqual(
            evidence["steps"][0]["load"]["summary"],
            "parameters: shared-iterations: 3 iterations shared by 1 VU (max 300s)",
        )
        self.assertEqual(
            evidence["steps"][0]["config"], "auto: sized for step 2 (3 iterations, 1 VU)"
        )
        self.assertEqual(evidence["steps"][2]["customConfig"], None)
        summary = (self.reports / "summary.md").read_text(encoding="utf-8")
        self.assertIn(
            "## Failed at step 2 http-orders: http-cart → http-orders → http-orders-status", summary
        )
        self.assertIn("skipped: an earlier step failed", summary)

    @patch("pg.perf_workflow.execute_k6")
    def test_fewer_rows_than_the_reader_needs_is_a_warning(self, execute) -> None:
        execute.side_effect = [
            (0, _result("http-cart", True, {"carts": 1})),
            (0, _result("http-orders", True)),
        ]
        self.assertEqual(
            run_workflow(plan("http-cart", "http-orders:5-iterations"), self.reports), 0
        )
        evidence = self.evidence()
        self.assertTrue(evidence["passed"])
        self.assertIn(
            "step 1 http-cart wrote 1 carts row; step 2 reads 5, so rows repeat",
            evidence["warnings"],
        )

    @patch("pg.perf_workflow.execute_k6")
    def test_plan_only_writes_the_summary_and_runs_nothing(self, execute) -> None:
        with patch("pg.perf_workflow.WORKFLOW_REPORTS_DIR", self.reports):
            self.assertEqual(perf_workflow.run(["--plan", "http-cart", "http-orders:5-vu-5m"]), 0)
        execute.assert_not_called()
        self.assertIsNone(self.evidence()["passed"])
        self.assertIn(
            "## Planned: http-cart → http-orders",
            (self.reports / "summary.md").read_text(encoding="utf-8"),
        )

    @patch("pg.perf_workflow.execute_k6")
    def test_a_rejected_workflow_exits_one_and_annotates_github_actions(self, execute) -> None:
        with patch("pg.perf_workflow.WORKFLOW_REPORTS_DIR", self.reports), patch.dict(
            os.environ, {"GITHUB_ACTIONS": "true"}
        ):
            self.assertEqual(perf_workflow.run(["http-orders", "http-cart"]), 1)
        execute.assert_not_called()
        self.assertIn(
            "::error title=Punch workflow::step 1 http-orders reads carts", sys.stdout.getvalue()
        )
        self.assertIn(
            "## Rejected: http-orders → http-cart",
            (self.reports / "summary.md").read_text(encoding="utf-8"),
        )

    @patch("pg.perf_workflow.execute_k6")
    def test_step_output_stays_expanded_in_the_github_actions_log(self, execute) -> None:
        # GitHub always renders a log group collapsed, which hides the k6 output.
        execute.side_effect = [
            (0, _result("http-cart", True, {"carts": 3})),
            (0, _result("http-orders", True)),
        ]
        with patch.dict(os.environ, {"GITHUB_ACTIONS": "true"}):
            self.assertEqual(run_workflow(plan("http-cart", "http-orders"), self.reports), 0)
        self.assertNotIn("::group::", sys.stdout.getvalue())
        self.assertNotIn("::endgroup::", sys.stdout.getvalue())

    @patch("pg.perf_workflow.execute_k6")
    def test_a_failed_step_is_a_github_actions_error_annotation(self, execute) -> None:
        execute.side_effect = [
            (0, _result("http-cart", True, {"carts": 3})),
            (99, _result("http-orders", False, {"orders": 0})),
        ]
        workflow = plan("http-cart", "http-orders", "http-orders-status:1-iteration")
        with patch.dict(os.environ, {"GITHUB_ACTIONS": "true"}):
            self.assertEqual(run_workflow(workflow, self.reports), 99)

        output = sys.stdout.getvalue()
        annotation = (
            "::error title=Punch step 2/3%3A http-orders::Docker Compose exited with code 99\n"
        )
        self.assertEqual(output.count("::error"), 1)
        positions = [
            output.index("Workflow step 2/3: http-orders"),
            output.index(annotation),
            output.index("Workflow failed at step 2 http-orders."),
        ]
        self.assertEqual(positions, sorted(positions))

    @patch("pg.perf_workflow.execute_k6")
    def test_a_step_whose_job_could_not_be_prepared_is_annotated(self, execute) -> None:
        execute.return_value = (1, None)
        with patch.dict(os.environ, {"GITHUB_ACTIONS": "true"}):
            self.assertEqual(run_workflow(plan("http-cart"), self.reports), 1)
        self.assertIn(
            "::error title=Punch step 1/1%3A http-cart::could not prepare the job\n",
            sys.stdout.getvalue(),
        )

    @patch("pg.perf_workflow.execute_k6")
    def test_step_annotations_stay_out_of_a_local_terminal(self, execute) -> None:
        execute.side_effect = [(99, _result("http-cart", False, {"carts": 0}))]
        with patch.dict(os.environ):
            os.environ.pop("GITHUB_ACTIONS", None)
            self.assertEqual(run_workflow(plan("http-cart", "http-orders"), self.reports), 99)
        self.assertNotIn("::error", sys.stdout.getvalue())

    def summary_writer(self, workflow, summaries: dict):
        """Point each step's k6 summary at a temp file the fake k6 run writes."""
        for step in workflow.steps:
            path = Path(self.temporary_directory.name) / f"{step.name}-summary.json"
            step.job = dataclasses.replace(step.job, summary_output=SummaryOutput(path))

        def execute(name, _args, **_kwargs):
            step = next(s for s in workflow.steps if s.name == name)
            payload = summaries[name]
            step.job.summary_output.path.write_text(json.dumps(payload), encoding="utf-8")
            return (0 if payload["passed"] else 99), _result(name, payload["passed"])

        return execute

    @patch("pg.perf_workflow.execute_k6")
    def test_threshold_results_and_emitted_metrics_reach_the_evidence(self, execute) -> None:
        workflow = plan("http-purchase")
        execute.side_effect = self.summary_writer(
            workflow,
            {
                "http-purchase": {
                    "passed": False,
                    "totalRequests": 12,
                    "errorRate": 0,
                    "p90Ms": 1200.4,
                    "checkPassRate": 1,
                    "durationMs": 9000,
                    "thresholds": [
                        {"metric": "http_req_duration", "expression": "p(95)<1000", "ok": False},
                        {"metric": "http_req_failed", "expression": "rate<0.01", "ok": True},
                    ],
                    "emittedMetrics": [
                        "checks",
                        "http_req_duration",
                        "http_req_failed",
                        "http_reqs",
                    ],
                }
            },
        )

        with patch.dict(os.environ, {"GITHUB_ACTIONS": "true"}):
            self.assertEqual(run_workflow(workflow, self.reports), 99)

        self.assertIn(
            "::error title=Punch step 1/1%3A http-purchase::Docker Compose exited with code 99; "
            "thresholds failed: http_req_duration p(95)<1000\n",
            sys.stdout.getvalue(),
        )
        [step] = self.evidence()["steps"]
        self.assertEqual(step["thresholds"][0]["expression"], "p(95)<1000")
        self.assertTrue(step["summary"].endswith("step-1-http-purchase/http-purchase-summary.json"))
        summary = (self.reports / "summary.md").read_text(encoding="utf-8")
        self.assertIn(
            "| 12 | 0.00% | p90 1200 ms | 100.00% | failed: `http_req_duration` p(95)<1000 |",
            summary,
        )
        self.assertIn("- Step 1 `http-purchase`: `http_req_duration` p(95)<1000 failed", summary)
        self.assertIn("- Step 1 `http-purchase`: `http_req_failed` rate<0.01 held", summary)

    @patch("pg.perf_workflow.execute_k6")
    def test_browser_summary_displays_reported_percentile(self, execute) -> None:
        workflow = plan("browser-cart:1-iteration")
        execute.side_effect = self.summary_writer(
            workflow,
            {
                "browser-cart": {
                    "passed": True,
                    "latencyPercentile": 75,
                    "latencyMs": 811.8,
                    "emittedMetrics": ["browser_http_req_duration"],
                }
            },
        )

        self.assertEqual(run_workflow(workflow, self.reports), 0)

        summary = (self.reports / "summary.md").read_text(encoding="utf-8")
        self.assertIn("| Latency |", summary)
        self.assertNotIn("| p90 |", summary)
        self.assertIn("| p75 812 ms |", summary)

    def test_saved_workflow_displays_legacy_p90(self) -> None:
        self.reports.mkdir()
        (self.reports / "workflow.json").write_text(
            json.dumps(
                {
                    "outcome": "passed",
                    "steps": [
                        {
                            "step": 1,
                            "job": "http-purchase",
                            "status": "passed",
                            "summary": "http-purchase-summary.json",
                            "metrics": {"p90Ms": 50.2},
                        }
                    ],
                }
            ),
            encoding="utf-8",
        )

        self.assertIn("| p90 50 ms |", render_summary(self.evidence()))

    @patch("pg.perf_workflow.execute_k6")
    def test_metrics_k6_did_not_emit_read_not_emitted_not_zero(self, execute) -> None:
        workflow = plan("browser-cart:1-iteration")
        execute.side_effect = self.summary_writer(
            workflow,
            {
                "browser-cart": {
                    "passed": True,
                    "totalRequests": 0,
                    "errorRate": 1,
                    "p90Ms": 0,
                    "checkPassRate": 1,
                    "durationMs": 3000,
                    "thresholds": [{"metric": "checks", "expression": "rate>0.95", "ok": True}],
                    "emittedMetrics": ["checks", "iterations"],
                }
            },
        )
        self.assertEqual(run_workflow(workflow, self.reports), 0)
        summary = (self.reports / "summary.md").read_text(encoding="utf-8")
        self.assertIn("| not emitted | not emitted | not emitted | 100.00% | held (1) |", summary)

    def test_a_planned_step_reads_planned_until_the_run_ends_without_it(self) -> None:
        write_evidence(plan("http-purchase"), None, self.reports)
        evidence = self.evidence()
        self.assertIn("| none | planned | — |", render_summary(evidence))
        self.assertIn("| none | not run | — |", render_summary(evidence, outcome="failed"))

    def test_the_runner_warning_appears_only_when_asked(self) -> None:
        evidence = {
            "outcome": "planned",
            "jobs": ["http-purchase"],
            "steps": [],
            "errors": [],
            "warnings": [],
        }
        self.assertNotIn(RUNNER_WARNING, render_summary(evidence))
        self.assertIn(RUNNER_WARNING, render_summary(evidence, runner_warning=True))
        self.assertTrue(
            render_summary(evidence).endswith(
                "### Details\n\n- No thresholds evaluated and no warnings.\n"
            )
        )

    @patch("pg.perf_workflow.execute_k6")
    def test_a_spec_file_plans_the_same_steps_as_positional_arguments(self, execute) -> None:
        spec = Path(self.temporary_directory.name) / "spec.json"
        spec.write_text(
            json.dumps(spec_document(parse_steps(["http-cart", "http-orders:5-vu-5m"]))),
            encoding="utf-8",
        )
        with patch("pg.perf_workflow.WORKFLOW_REPORTS_DIR", self.reports):
            self.assertEqual(perf_workflow.run(["--plan", "--spec", str(spec)]), 0)
        execute.assert_not_called()
        steps = self.evidence()["steps"]
        self.assertEqual([s["job"] for s in steps], ["http-cart", "http-orders"])
        self.assertEqual(steps[0]["config"], "auto: sized for step 2 (1569 iterations, 7 VUs)")

    @patch("pg.perf_workflow.execute_k6")
    def test_an_invalid_spec_is_rejected_with_evidence(self, execute) -> None:
        spec = Path(self.temporary_directory.name) / "spec.json"
        spec.write_text(json.dumps({"version": 9, "steps": []}), encoding="utf-8")
        with patch("pg.perf_workflow.WORKFLOW_REPORTS_DIR", self.reports):
            self.assertEqual(perf_workflow.run(["--spec", str(spec)]), 1)
        execute.assert_not_called()
        evidence = self.evidence()
        self.assertEqual(evidence["outcome"], "rejected")
        self.assertRegex(evidence["errors"][0], r"^spec .*spec\.json: spec version must be 3$")

    def test_a_rejected_plan_records_unresolved_steps_without_a_load(self) -> None:
        # The data link fails before any load is resolved, so the auto steps have none.
        write_evidence(plan("http-orders", "http-cart"), None, self.reports)
        steps = self.evidence()["steps"]
        self.assertEqual(
            [(s["request"], s["load"], s["config"]) for s in steps],
            [
                ("auto", None, "auto"),
                ("auto", None, "auto"),
            ],
        )

    def test_steps_and_spec_are_mutually_exclusive(self) -> None:
        with patch("sys.stderr", StringIO()):
            for args in (["--spec", "x.json", "http-cart"], []):
                with self.subTest(args=args), self.assertRaises(SystemExit) as caught:
                    perf_workflow.run(args)
                self.assertEqual(caught.exception.code, 2)

    @patch("pg.perf_workflow.execute_k6")
    def test_load_flags_set_the_last_step(self, execute) -> None:
        with patch("pg.perf_workflow.WORKFLOW_REPORTS_DIR", self.reports):
            code = perf_workflow.run(
                [
                    "http-cart",
                    "http-orders",
                    "--executor",
                    "constant-vus",
                    "--vus",
                    "5",
                    "--duration",
                    "2m",
                    "--plan",
                ]
            )
        self.assertEqual(code, 0)
        execute.assert_not_called()
        cart, orders = self.evidence()["steps"]
        self.assertEqual(orders["request"], "parameters")
        self.assertEqual(
            orders["load"],
            {
                "name": "parameters",
                "source": "parameters",
                "summary": "parameters: constant-vus: 5 VUs for 2m",
            },
        )
        # Earlier steps keep their auto sizing, now for the last step's parameters.
        self.assertEqual(cart["request"], "auto")
        self.assertTrue(cart["config"].startswith("auto: sized for step 2 ("), cart["config"])

    @patch("pg.perf_workflow.execute_k6")
    def test_load_flags_skip_trailing_empty_steps(self, execute) -> None:
        with patch("pg.perf_workflow.WORKFLOW_REPORTS_DIR", self.reports):
            self.assertEqual(perf_workflow.run(["http-purchase", "none", "--quick", "--plan"]), 0)
        execute.assert_not_called()
        [purchase] = self.evidence()["steps"]
        self.assertEqual((purchase["request"], purchase["load"]["name"]), ("quick", "quick"))

    def test_load_flags_conflict_with_a_last_step_suffix(self) -> None:
        cases = {
            ("http-cart", "http-orders:quick", "--baseline"): "conflict with http-orders:quick",
            ("http-cart", "http-orders:auto", "--quick"): "conflict with http-orders:auto",
            ("--spec", "x.json", "--quick"): "--spec",
            ("http-cart", "http-orders", "--vus", "5"): "--vus requires --executor",
        }
        for args, reason in cases.items():
            errors = StringIO()
            with self.subTest(args=args), patch("sys.stderr", errors):
                with self.assertRaises(SystemExit) as caught:
                    perf_workflow.run(list(args))
                self.assertEqual(caught.exception.code, 2)
                self.assertIn(reason, errors.getvalue())


class RenamedCommandTests(unittest.TestCase):
    def test_perf_chain_names_its_replacement(self) -> None:
        out = StringIO()
        with patch("sys.stdout", out), patch("sys.stderr", out):
            self.assertEqual(cli.main(["perf:chain", "http-cart"]), 1)
        self.assertIn("perf:chain was renamed to perf:workflow", out.getvalue())
        self.assertIn("perf:workflow", cli.COMMANDS)
        self.assertNotIn("perf:chain", cli.COMMANDS)

    def test_workflow_evidence_names_its_jobs(self) -> None:
        with TemporaryDirectory() as temporary:
            write_evidence(
                plan_workflow(parse_steps(["http-cart"]), CATALOG), None, Path(temporary)
            )
            evidence = json.loads((Path(temporary) / "workflow.json").read_text(encoding="utf-8"))
        self.assertEqual(evidence["jobs"], ["http-cart"])
        self.assertNotIn("sequence", evidence)
        self.assertEqual([step["job"] for step in evidence["steps"]], ["http-cart"])


if __name__ == "__main__":
    unittest.main()
