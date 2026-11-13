from __future__ import annotations

import json
import math
import re
import sys
import unittest
from pathlib import Path

import yaml

sys.path.insert(0, str(Path(__file__).resolve().parent.parent.parent))

from pg.paths import PERF_JOBS_DIR, PERF_OPTIONS_DIR, REPO_ROOT  # noqa: E402
from punch.catalog import load_catalog  # noqa: E402
from punch.job import load_job  # noqa: E402
from punch.load import baseline_load  # noqa: E402
from punch.sizing import size_producer  # noqa: E402


class K6JobCoverageTests(unittest.TestCase):
    def test_jobs_cover_every_typescript_build_entry_once(self) -> None:
        package = json.loads(
            (REPO_ROOT / "tests" / "performance" / "k6" / "package.json").read_text(
                encoding="utf-8"
            )
        )
        build_entries = [
            token for token in package["scripts"]["build"].split() if token.endswith(".ts")
        ]
        expected_scripts = {
            "/scripts/scenarios/" + str(Path(entry).relative_to("scenarios").with_suffix(".js"))
            for entry in build_entries
        }
        job_paths = sorted(PERF_JOBS_DIR.glob("*.yaml"))
        jobs = [load_job(path) for path in job_paths]

        expected_names = {
            "browser-cart",
            "browser-purchase",
            "http-auth-login",
            "http-cart",
            "http-me-hot-status",
            "http-orders",
            "http-orders-status",
            "http-purchase",
            "http-purchase-registered",
        }
        expected_compose_service = {
            name: ("k6-browser" if name.startswith("browser-") else "k6") for name in expected_names
        }
        # The load shape is never a VUS/ITERATIONS/DURATION variable: it comes
        # from loadOptions (PUNCH_LOAD_*) or `k6 run --config` (spec.k6.baseline).
        expected_environment_forward = {
            "browser-cart": ["BASE_URL"],
            "browser-purchase": ["BASE_URL"],
            "http-auth-login": ["BASE_URL", "DEMO_PASSWORD"],
            "http-cart": ["BASE_URL"],
            "http-me-hot-status": ["BASE_URL"],
            "http-orders": ["BASE_URL"],
            "http-orders-status": [
                "BASE_URL",
                "EXPECT_TEMPERATURE",
                "ORDER_COOL_DOWN_SECONDS",
            ],
            "http-purchase": ["BASE_URL"],
            "http-purchase-registered": ["BASE_URL", "USERS"],
        }
        ramp = lambda vus: {  # noqa: E731
            "executor": "ramping-vus",
            "startVUs": 0,
            "stages": [
                {"duration": "30s", "target": vus},
                {"duration": "2m", "target": vus},
                {"duration": "30s", "target": 0},
            ],
        }
        arrival = lambda duration, pre, max_vus, rate: {  # noqa: E731
            "executor": "constant-arrival-rate",
            "rate": rate,
            "timeUnit": "1s",
            "duration": duration,
            "preAllocatedVUs": pre,
            "maxVUs": max_vus,
        }
        browser = {"options": {"browser": {"type": "chromium"}}}
        expected_baseline = {
            "http-purchase": ramp(5),
            "http-purchase-registered": ramp(3),
            "http-cart": arrival("2m", 4, 10, 2),
            "http-auth-login": arrival("1m", 4, 10, 2),
            "http-orders": arrival("2m", 2, 6, 1),
            "http-orders-status": {
                "executor": "per-vu-iterations",
                "vus": 2,
                "iterations": 10,
                "maxDuration": "5m",
            },
            "http-me-hot-status": {"executor": "constant-vus", "vus": 5, "duration": "1m"},
            "browser-cart": {
                "executor": "shared-iterations",
                "vus": 2,
                "iterations": 10,
                "maxDuration": "5m",
                **browser,
            },
            "browser-purchase": {
                "executor": "constant-vus",
                "vus": 2,
                "duration": "1m",
                **browser,
            },
        }
        expected_data = {
            "http-cart": {"produces": {"carts": ("http-orders",)}, "requires": ()},
            "browser-cart": {"produces": {"carts": ("http-orders",)}, "requires": ()},
            "http-orders": {
                "produces": {"orders": ("http-orders-status",)},
                "requires": ("carts",),
            },
            "http-purchase": {"produces": {"orders": ("http-orders-status",)}, "requires": ()},
            "browser-purchase": {"produces": {"orders": ("http-orders-status",)}, "requires": ()},
            "http-orders-status": {"produces": {}, "requires": ("orders",)},
            "http-purchase-registered": {
                "produces": {"owned-orders": ("http-auth-login",)},
                "requires": (),
            },
            "http-auth-login": {
                "produces": {"auth-tokens": ("http-me-hot-status",)},
                "requires": (),
                "optional": ("owned-orders",),
            },
            "http-me-hot-status": {"produces": {}, "requires": ("auth-tokens",)},
        }
        expected_description = {
            "http-cart": "Reserve carts, no checkout",
            "browser-cart": "Reserve carts in Chromium",
            "http-orders": "Create orders from carts",
            "http-orders-status": "Read order status",
            "http-auth-login": "Log in, capture tokens",
            "http-me-hot-status": "Poll hot-status banner",
            "http-purchase": "Full purchase journey",
            "browser-purchase": "Full purchase in Chromium",
            "http-purchase-registered": "Purchase as demo users",
        }
        self.assertEqual(len(job_paths), len(expected_names))
        self.assertEqual({path.stem for path in job_paths}, expected_names)
        self.assertEqual({job.k6_script for job in jobs}, expected_scripts)
        self.assertEqual(len({job.name for job in jobs}), len(jobs))
        for path, job in zip(job_paths, jobs):
            with self.subTest(job=path.stem):
                document = yaml.safe_load(path.read_text(encoding="utf-8"))
                self.assertEqual(job.name, path.stem)
                self.assertEqual(job.k6_script, f"/scripts/scenarios/{path.stem}/{path.stem}.js")
                self.assertEqual(job.description, expected_description[path.stem])
                self.assertTrue(3 <= len(job.description.split()) <= 5)
                scenario_source = (
                    REPO_ROOT / "tests/performance/k6/scenarios" / path.stem / f"{path.stem}.ts"
                ).read_text(encoding="utf-8")
                # The scenario's own handleSummary must write the report the
                # YAML points Punch at, or Punch prints no metrics.
                self.assertIn(f'"/scripts/reports/{path.stem}-summary.json"', scenario_source)
                self.assertIn(f'"/scripts/reports/{path.stem}-report.html"', scenario_source)
                self.assertIn(f'suite: "mini-commerce-{path.stem}"', scenario_source)
                self.assertIn("...loadOptions(", scenario_source)
                if path.stem.startswith("browser-"):
                    self.assertIn("loadOptions({ browser: true })", scenario_source)
                # Script options outrank `k6 run --config`; a shape here would win.
                self.assertNotRegex(
                    scenario_source, r"\b(scenarios|vus|iterations|duration|stages):"
                )
                self.assertNotRegex(scenario_source, r"__ENV\.(VUS|ITERATIONS|DURATION)\b")
                self.assertEqual(
                    job.k6_baseline, PERF_OPTIONS_DIR / "baseline" / f"{path.stem}.json"
                )
                self.assertEqual(
                    json.loads(job.k6_baseline.read_text(encoding="utf-8")),
                    {"scenarios": {"default": expected_baseline[path.stem]}},
                )
                self.assertEqual(
                    document["spec"]["compose"],
                    {
                        "file": "infra/docker/compose.performance.yaml",
                        "service": expected_compose_service[path.stem],
                    },
                )
                self.assertEqual(job.working_directory, REPO_ROOT)
                self.assertEqual(
                    job.compose_file,
                    REPO_ROOT / "infra" / "docker" / "compose.performance.yaml",
                )
                self.assertEqual(job.compose_service, expected_compose_service[path.stem])
                if path.stem in expected_data:
                    expected = expected_data[path.stem]
                    self.assertEqual(job.data.directory, REPO_ROOT / "tests/performance/k6/data")
                    self.assertEqual(job.data.mounted_at, "/scripts/data")
                    self.assertEqual(
                        {product.dataset: product.targets for product in job.data.produces},
                        expected["produces"],
                    )
                    self.assertEqual(job.data.requires, expected["requires"])
                    self.assertEqual(job.data.optional, expected.get("optional", ()))
                else:
                    self.assertIsNone(job.data)
                self.assertEqual(
                    document["spec"]["outputs"]["summary"]["path"],
                    f"tests/performance/k6/reports/{path.stem}-summary.json",
                )
                self.assertEqual(
                    job.summary_output.path,
                    REPO_ROOT
                    / "tests"
                    / "performance"
                    / "k6"
                    / "reports"
                    / f"{path.stem}-summary.json",
                )
                self.assertEqual(
                    document["spec"]["environment"],
                    {"forward": expected_environment_forward[path.stem]},
                )

        scenarios_dir = REPO_ROOT / "tests/performance/k6/scenarios"
        self.assertEqual({p.name for p in scenarios_dir.iterdir() if p.is_dir()}, expected_names)


class K6OptionsPresetTests(unittest.TestCase):
    def test_presets_are_native_single_scenario_k6_configs(self) -> None:
        presets = sorted(PERF_OPTIONS_DIR.glob("*.json"))
        self.assertEqual(
            sorted(path.stem for path in presets),
            [
                "1-iteration",
                "1-iteration-browser",
                "1-vu-5m",
                "5-iterations",
                "5-iterations-browser",
                "5-vu-5m",
            ],
        )
        for path in presets:
            with self.subTest(preset=path.stem):
                config = json.loads(path.read_text(encoding="utf-8"))
                self.assertEqual(list(config), ["scenarios"])
                [scenario] = config["scenarios"].values()
                self.assertIn(scenario["executor"], ("shared-iterations", "constant-vus"))
                browser = scenario.get("options", {}).get("browser", {}).get("type")
                self.assertEqual(browser, "chromium" if path.stem.endswith("-browser") else None)


class LoadProfileTests(unittest.TestCase):
    def test_no_preset_shadows_a_named_load(self) -> None:
        for name in ("default", "quick", "baseline"):
            self.assertFalse((PERF_OPTIONS_DIR / f"{name}.json").exists())

    def test_baselines_size_within_the_producer_budgets(self) -> None:
        catalog = load_catalog(PERF_JOBS_DIR)
        for producer, target, rows, iterations, vus, seconds in (
            ("http-cart", "http-orders", 120, 138, 1, 152),
            ("browser-cart", "http-orders", 120, 138, 2, 187),
            ("http-auth-login", "http-me-hot-status", 273, 314, 2, 189),
        ):
            with self.subTest(producer=producer):
                plan = size_producer(
                    catalog.jobs[producer],
                    target,
                    catalog,
                    baseline_load(catalog.jobs[target]),
                )
                self.assertEqual(
                    (plan.rows_needed, plan.iterations, plan.vus), (rows, iterations, vus)
                )
                self.assertEqual(math.ceil(plan.estimated_seconds), seconds)


class ComposeScriptPathTests(unittest.TestCase):
    def test_every_compose_scenario_path_is_a_job_script(self) -> None:
        compose = (REPO_ROOT / "infra/docker/compose.performance.yaml").read_text(encoding="utf-8")
        scripts = {load_job(p).k6_script for p in PERF_JOBS_DIR.glob("*.yaml")}
        referenced = set(re.findall(r"/scripts/scenarios/[\w-]+/[\w-]+\.js", compose))
        self.assertTrue(referenced)
        self.assertLessEqual(referenced, scripts)


class K6JobCatalogTests(unittest.TestCase):
    def test_job_catalog_links_are_valid(self) -> None:
        from punch.catalog import load_catalog

        catalog = load_catalog(PERF_JOBS_DIR)
        self.assertEqual(catalog.producers_of("carts"), ("browser-cart", "http-cart"))
        self.assertEqual(catalog.consumers_of("carts"), ("http-orders",))
        self.assertEqual(
            catalog.producers_of("orders"),
            ("browser-purchase", "http-orders", "http-purchase"),
        )
        self.assertEqual(catalog.consumers_of("orders"), ("http-orders-status",))
        self.assertEqual(catalog.producers_of("owned-orders"), ("http-purchase-registered",))
        self.assertEqual(catalog.consumers_of("owned-orders"), ("http-auth-login",))
        self.assertEqual(catalog.producers_of("auth-tokens"), ("http-auth-login",))
        self.assertEqual(catalog.consumers_of("auth-tokens"), ("http-me-hot-status",))
