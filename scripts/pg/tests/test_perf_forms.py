from __future__ import annotations

import sys
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parent.parent.parent))

from pg import (
    cli,  # noqa: E402
    perf_forms,  # noqa: E402
)
from pg.paths import PERF_JOBS_DIR  # noqa: E402
from pg.perf_dispatch import normalize  # noqa: E402
from pg.perf_forms import (  # noqa: E402
    FormsError,
    option_blocks,
    paths,
    render,
    standalone,
    workflow_label,
    workflows,
)
from pg.perf_spec import BASELINE, QUICK  # noqa: E402
from pg.perf_workflow import parse_steps, plan_workflow  # noqa: E402
from punch.catalog import load_catalog  # noqa: E402

CATALOG = load_catalog(PERF_JOBS_DIR)
STANDALONE = [
    "browser-cart",
    "browser-purchase",
    "http-auth-login",
    "http-cart",
    "http-purchase",
    "http-purchase-registered",
]
WORKFLOWS = [
    ("browser-cart", "http-orders"),
    ("browser-cart", "http-orders", "http-orders-status"),
    ("browser-purchase", "http-orders-status"),
    ("http-auth-login", "http-me-hot-status"),
    ("http-cart", "http-orders"),
    ("http-cart", "http-orders", "http-orders-status"),
    ("http-purchase", "http-orders-status"),
    ("http-purchase-registered", "http-auth-login"),
    ("http-purchase-registered", "http-auth-login", "http-me-hot-status"),
]


def fake_catalog(spec: dict) -> SimpleNamespace:
    """name -> (produces {dataset: [targets]}, requires, optional)."""
    jobs = {}
    for name, (produces, requires, optional) in spec.items():
        jobs[name] = SimpleNamespace(
            data=SimpleNamespace(
                produces=[
                    SimpleNamespace(dataset=d, targets=tuple(t)) for d, t in produces.items()
                ],
                requires=tuple(requires),
                optional=tuple(optional),
            )
        )
    return SimpleNamespace(jobs=jobs)


class DerivationTests(unittest.TestCase):
    def test_the_current_catalog_offers_six_standalone_jobs(self) -> None:
        self.assertEqual(standalone(CATALOG), STANDALONE)

    def test_the_current_catalog_offers_nine_workflows_that_all_plan(self) -> None:
        kept, dropped = workflows(CATALOG)
        self.assertEqual(kept, WORKFLOWS)
        self.assertEqual(dropped, [])
        for workflow in kept:
            with self.subTest(workflow=workflow):
                self.assertEqual(plan_workflow(parse_steps(workflow), CATALOG).errors, [])

    def test_paths_are_acyclic_unique_and_bounded(self) -> None:
        catalog = fake_catalog(
            {
                "a": ({"x": ["b"], "x2": ["b"]}, [], []),
                "b": ({"y": ["c"]}, ["x", "x2"], ["z"]),
                "c": ({"z": ["b", "d"]}, ["y"], []),
                "d": ({"w": ["e"]}, ["z"], []),
                "e": ({}, ["w"], []),
            }
        )
        self.assertEqual(standalone(catalog), ["a"])
        self.assertEqual(paths(catalog), [("a", "b"), ("a", "b", "c"), ("a", "b", "c", "d")])

    def test_a_link_needs_the_target_to_declare_the_dataset(self) -> None:
        catalog = fake_catalog(
            {
                "a": ({"x": ["b", "c"]}, [], []),
                "b": ({}, ["x"], []),
                "c": ({}, [], []),
            }
        )
        self.assertEqual(paths(catalog), [("a", "b")])

    def test_workflow_labels_use_an_ascii_arrow(self) -> None:
        self.assertEqual(workflow_label(("http-cart", "http-orders")), "http-cart -> http-orders")


class DispatchLoadTests(unittest.TestCase):
    def plan_recording(self, failing: str | None = None):
        planned = []

        def plan(steps, catalog, options_dir):
            planned.append(list(steps))
            failed = any(step.mode == failing for step in steps)
            return SimpleNamespace(errors=["not enough rows"] if failed else [])

        return planned, plan

    def test_each_path_plans_under_both_dispatch_loads_as_normalize_builds_them(self) -> None:
        planned, plan = self.plan_recording()
        with patch("pg.perf_forms.plan_workflow", side_effect=plan):
            kept, _ = workflows(CATALOG)
        self.assertEqual(kept, WORKFLOWS)
        expected = []
        for workflow in WORKFLOWS:
            for load in (QUICK, BASELINE):
                request = {"kind": "workflow", "selection": workflow_label(workflow), "load": load}
                steps, errors = normalize(request, CATALOG)
                self.assertEqual(errors, [])
                expected.append(steps)
        self.assertEqual(planned, expected)

    def test_a_path_that_fails_under_either_load_is_dropped(self) -> None:
        for failing in (QUICK, BASELINE):
            with self.subTest(load=failing):
                _, plan = self.plan_recording(failing)
                with patch("pg.perf_forms.plan_workflow", side_effect=plan):
                    kept, dropped = workflows(CATALOG)
                self.assertEqual(kept, [])
                self.assertEqual(len(dropped), len(WORKFLOWS))
                self.assertEqual(
                    dropped[0], f"{workflow_label(WORKFLOWS[0])} ({failing}): not enough rows"
                )


class NoWorkloadTests(unittest.TestCase):
    def test_the_forms_no_longer_derive_workloads(self) -> None:
        for name in (
            "workloads",
            "custom_workloads",
            "parse_workload",
            "CUSTOM_PREFIX",
            "CUSTOM_DIR",
        ):
            with self.subTest(name=name):
                self.assertFalse(hasattr(perf_forms, name))


class RenderTests(unittest.TestCase):
    TEXT = (
        "on:\n"
        "  workflow_dispatch:\n"
        "    inputs:\n"
        "      job:\n"
        "        options:\n"
        "          # BEGIN perf:forms jobs\n"
        "          - stale\n"
        "          # END perf:forms jobs\n"
        "      workflow:\n"
        "        options:\n"
        "          # BEGIN perf:forms workflows\n"
        "          # END perf:forms workflows\n"
    )

    def test_only_the_marked_blocks_change(self) -> None:
        blocks = {"jobs": ["a", "b c"], "workflows": ["a -> b"]}
        rendered = render(self.TEXT, blocks)
        self.assertEqual(
            rendered,
            self.TEXT.replace(
                "          - stale\n", '          - "a"\n          - "b c"\n'
            ).replace(
                "          # BEGIN perf:forms workflows\n",
                '          # BEGIN perf:forms workflows\n          - "a -> b"\n',
            ),
        )
        self.assertEqual(render(rendered, blocks), rendered)

    def test_an_unknown_block_or_a_file_without_blocks_is_an_error(self) -> None:
        with self.assertRaisesRegex(FormsError, "unknown generated block 'workflows'"):
            render(self.TEXT, {"jobs": []})
        with self.assertRaisesRegex(FormsError, "no '# BEGIN perf:forms <id>' block"):
            render("on: push\n", {"jobs": []})

    def test_option_blocks_name_the_two_lists(self) -> None:
        blocks, dropped = option_blocks(CATALOG)
        self.assertEqual(dropped, [])
        self.assertEqual(
            blocks,
            {
                "jobs": STANDALONE,
                "workflows": [workflow_label(r) for r in WORKFLOWS],
            },
        )

    def test_the_command_is_registered(self) -> None:
        self.assertIn("perf:forms", cli.COMMANDS)


if __name__ == "__main__":
    unittest.main()
