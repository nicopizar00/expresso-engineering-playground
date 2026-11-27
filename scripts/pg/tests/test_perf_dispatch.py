from __future__ import annotations

import json
import sys
import unittest
from io import StringIO
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parent.parent.parent))

from pg import cli, perf_dispatch  # noqa: E402
from pg.paths import PERF_JOBS_DIR  # noqa: E402
from pg.perf_dispatch import INPUTS, LOADS, env_name, normalize  # noqa: E402
from pg.perf_forms import standalone, workflow_label, workflows
from pg.perf_spec import BASELINE, QUICK, StepRequest, spec_document  # noqa: E402
from pg.perf_workflow import (  # noqa: E402
    RUNNER_WARNING,
    StepRecord,
    parse_steps,
    plan_workflow,
    write_evidence,
)
from punch.catalog import load_catalog  # noqa: E402

CATALOG = load_catalog(PERF_JOBS_DIR)
STATUS_WORKFLOW = "http-cart -> http-orders -> http-orders-status"


def request(kind: str, selection: str, load: str) -> dict:
    return {"kind": kind, "selection": selection, "load": load}


def environ(values: dict, **extra: str) -> dict:
    env = {env_name(name): value for name, value in values.items()}
    env.update(
        GITHUB_EVENT_NAME="workflow_dispatch",
        GITHUB_REF="refs/heads/main",
        GITHUB_SHA="abc123",
        GITHUB_ACTOR="octo",
        GITHUB_RUN_ID="42",
        GITHUB_RUN_ATTEMPT="1",
        PERF_RUNNER_LABEL="ubuntu-latest",
        SECRET_TOKEN="do-not-copy",
    )
    env.update(extra)
    return env


class NormalizeTests(unittest.TestCase):
    def test_the_three_inputs_travel_as_upper_snake_case_env(self) -> None:
        self.assertEqual(INPUTS, ("kind", "selection", "load"))
        self.assertEqual(LOADS, ("quick", "baseline"))
        self.assertEqual(
            [env_name(name) for name in INPUTS], ["PERF_KIND", "PERF_SELECTION", "PERF_LOAD"]
        )

    def test_a_job_gives_its_only_step_the_load(self) -> None:
        for load, mode in (("quick", QUICK), ("baseline", BASELINE)):
            with self.subTest(load=load):
                steps, errors = normalize(request("job", "http-purchase", load), CATALOG)
                self.assertEqual(errors, [])
                self.assertEqual(steps, [StepRequest("http-purchase", mode)])

    def test_workflow_quick_runs_quick_on_every_step(self) -> None:
        steps, errors = normalize(request("workflow", STATUS_WORKFLOW, "quick"), CATALOG)
        self.assertEqual(errors, [])
        self.assertEqual(
            spec_document(steps)["steps"],
            [
                {"job": "http-cart", "load": {"mode": "quick"}},
                {"job": "http-orders", "load": {"mode": "quick"}},
                {"job": "http-orders-status", "load": {"mode": "quick"}},
            ],
        )
        result = plan_workflow(steps, CATALOG)
        self.assertEqual(result.errors, [])
        self.assertEqual([step.sizing for step in result.steps], [None, None, None])
        # Unsized writers still write the datasets their readers read.
        self.assertEqual([step.produce for step in result.steps], [["carts"], ["orders"], []])

    def test_workflow_baseline_sizes_earlier_steps_for_the_last_baseline(self) -> None:
        steps, errors = normalize(request("workflow", STATUS_WORKFLOW, "baseline"), CATALOG)
        self.assertEqual(errors, [])
        self.assertEqual(
            steps,
            [
                StepRequest("http-cart"),
                StepRequest("http-orders"),
                StepRequest("http-orders-status", BASELINE),
            ],
        )
        result = plan_workflow(steps, CATALOG)
        self.assertEqual(result.errors, [])
        self.assertEqual([step.sized_for for step in result.steps], [2, 3, None])

    def test_a_single_run_of_a_consumer_names_its_producers(self) -> None:
        _steps, errors = normalize(request("job", "http-orders", "quick"), CATALOG)
        self.assertEqual(
            errors,
            [
                "http-orders reads data an earlier step writes (carts from browser-cart or "
                "http-cart); run it from perf-workflow.yml"
            ],
        )

    def test_an_unknown_or_stale_workflow_is_rejected(self) -> None:
        steps, errors = normalize(request("workflow", "http-orders -> http-cart", "quick"), CATALOG)
        self.assertEqual(steps, [])
        self.assertEqual(len(errors), 1)
        self.assertRegex(
            errors[0], r"^unknown or stale workflow 'http-orders -> http-cart'; use one of: "
        )

    def test_unknown_load_is_rejected(self) -> None:
        for load in ("default", "auto", "5-vu-5m", "1 journey", "Quick", " quick", ""):
            with self.subTest(load=load):
                steps, errors = normalize(request("job", "http-purchase", load), CATALOG)
                self.assertEqual(steps, [])
                self.assertEqual(errors, [f"unknown load {load!r}; use quick or baseline"])

    def test_selection_and_load_errors_are_reported_together(self) -> None:
        _steps, errors = normalize(request("job", "nope", "nope"), CATALOG)
        self.assertEqual(len(errors), 2)
        self.assertTrue(errors[0].startswith("unknown job 'nope'"), errors[0])
        self.assertTrue(errors[1].startswith("unknown load 'nope'"), errors[1])

    def test_an_unknown_kind_is_rejected(self) -> None:
        _steps, errors = normalize(request("graph", "http-purchase", "quick"), CATALOG)
        self.assertEqual(errors, ["unknown kind 'graph'; use job or workflow"])

    def test_every_offered_selection_and_load_plans(self) -> None:
        kept, _ = workflows(CATALOG)
        for load in LOADS:
            for name in standalone(CATALOG):
                with self.subTest(job=name, load=load):
                    steps, errors = normalize(request("job", name, load), CATALOG)
                    self.assertEqual(errors, [])
                    self.assertEqual(plan_workflow(steps, CATALOG).errors, [])
            for path in kept:
                with self.subTest(workflow=path, load=load):
                    steps, errors = normalize(
                        request("workflow", workflow_label(path), load), CATALOG
                    )
                    self.assertEqual(errors, [])
                    self.assertEqual(plan_workflow(steps, CATALOG).errors, [])


class DispatchTests(unittest.TestCase):
    def setUp(self) -> None:
        self.temporary_directory = TemporaryDirectory()
        self.root = Path(self.temporary_directory.name)
        self.dir = self.root / "dispatch"
        self.workflow = self.root / "workflow"
        self.output = self.root / "github-output"
        self.step_summary = self.root / "step-summary.md"
        self.out = patch("sys.stdout", StringIO())
        self.out.start()
        # dispatch() clears the workflow evidence; keep it off the real reports directory.
        self.workflow_dir = patch("pg.perf_dispatch.WORKFLOW_REPORTS_DIR", self.workflow)
        self.workflow_dir.start()

    def tearDown(self) -> None:
        self.workflow_dir.stop()
        self.out.stop()
        self.temporary_directory.cleanup()

    def read(self, name: str) -> dict:
        return json.loads((self.dir / name).read_text(encoding="utf-8"))

    def dispatch_job(self) -> None:
        values = request("job", "http-purchase", "quick")
        self.assertEqual(perf_dispatch.dispatch(environ(values), self.dir), 0)

    def test_a_valid_dispatch_writes_request_spec_record_and_outputs(self) -> None:
        values = request("workflow", "browser-cart -> http-orders", "baseline")
        # A leftover per-step value is not one of the three inputs and must not be copied.
        env = environ(values, GITHUB_OUTPUT=str(self.output), PERF_LOAD_1="old-form-value")
        code = perf_dispatch.dispatch(env, self.dir)
        self.assertEqual(code, 0)
        self.assertEqual(self.read("request.json"), values)
        self.assertEqual(
            self.read("spec.json"),
            spec_document([StepRequest("browser-cart"), StepRequest("http-orders", BASELINE)]),
        )
        self.assertEqual((self.dir / "spec.json").stat().st_mode & 0o222, 0)
        record = self.read("dispatch.json")
        self.assertEqual(
            set(record),
            {
                "version",
                "event",
                "actor",
                "run",
                "artifact",
                "runner",
                "stage",
                "status",
                "errors",
                "problems",
            },
        )
        self.assertEqual(record["artifact"], "perf-42-1")
        self.assertEqual(
            record["event"],
            {"name": "workflow_dispatch", "ref": "refs/heads/main", "sha": "abc123"},
        )
        self.assertEqual((record["stage"], record["status"]), ("normalize", None))
        self.assertEqual(self.output.read_text(encoding="utf-8"), "browser=true\n")
        for path in self.dir.iterdir():
            text = path.read_text(encoding="utf-8")
            self.assertNotIn("do-not-copy", text)
            self.assertNotIn("old-form-value", text)

    def test_a_rejected_dispatch_writes_no_spec_and_annotates(self) -> None:
        values = request("workflow", "nope", "quick")
        env = environ(values, GITHUB_OUTPUT=str(self.output))
        with patch.dict("os.environ", {"GITHUB_ACTIONS": "true"}):
            self.assertEqual(perf_dispatch.dispatch(env, self.dir), 1)
        self.assertFalse((self.dir / "spec.json").exists())
        self.assertRegex(
            self.read("dispatch.json")["errors"][0], r"^unknown or stale workflow 'nope'"
        )
        self.assertIn(
            "::error title=Punch dispatch::unknown or stale workflow", sys.stdout.getvalue()
        )
        self.assertFalse(self.output.exists())

    def test_a_new_dispatch_never_keeps_an_earlier_spec(self) -> None:
        self.dispatch_job()
        (self.dir / "compose-logs.txt").write_text("old", encoding="utf-8")
        bad = request("job", "http-purchase", "nope")
        self.assertEqual(perf_dispatch.dispatch(environ(bad), self.dir), 1)
        self.assertEqual(
            sorted(p.name for p in self.dir.iterdir()), ["dispatch.json", "request.json"]
        )

    def test_a_new_dispatch_clears_workflow_evidence_from_an_earlier_run(self) -> None:
        write_evidence(plan_workflow(parse_steps(["http-cart"]), CATALOG), None, self.workflow)
        bad = request("job", "http-orders", "quick")
        self.assertEqual(
            perf_dispatch.dispatch(environ(bad), self.dir, workflow_dir=self.workflow), 1
        )
        self.assertFalse(self.workflow.exists())
        self.assertEqual(self.finalize("failure"), 0)
        self.assertTrue(self.summary().startswith("## Rejected: `http-orders`"))

    def test_stage_records_how_far_the_job_got(self) -> None:
        self.dispatch_job()
        self.assertEqual(perf_dispatch.stage("stack", self.dir), 0)
        self.assertEqual(self.read("dispatch.json")["stage"], "stack")
        self.assertEqual(perf_dispatch.stage("teleport", self.dir), 1)

    def test_an_unknown_load_is_rejected_before_docker_and_recorded(self) -> None:
        values = request("workflow", "http-cart -> http-orders", "Custom config")
        self.assertEqual(perf_dispatch.dispatch(environ(values), self.dir), 1)
        self.assertFalse((self.dir / "spec.json").exists())
        self.assertEqual(self.read("request.json"), values)
        self.assertRegex(self.read("dispatch.json")["errors"][0], r"^unknown load 'Custom config'")
        self.assertEqual(self.finalize("failure"), 0)
        self.assertEqual(self.read("dispatch.json")["status"], "rejected")
        self.assertTrue(self.summary().startswith("## Rejected: `http-cart -> http-orders`"))
        self.assertIn("unknown load 'Custom config'", self.summary())

    # --- finalize ---------------------------------------------------------

    def workflow_evidence(self, passed: bool, with_summary: bool = True) -> None:
        plan = plan_workflow(parse_steps(["http-purchase"]), CATALOG)
        summary = self.root / "http-purchase-summary.json"
        if with_summary:
            summary.write_text("{}", encoding="utf-8")
        record = StepRecord(
            plan.steps[0],
            "passed" if passed else "failed",
            exit_code=0 if passed else 99,
            summary=str(summary),
            seconds=1.0,
        )
        write_evidence(plan, [record], self.workflow)

    def finalize(self, job: str) -> int:
        env = environ(request("job", "http-purchase", "quick"), PERF_JOB_STATUS=job)
        return perf_dispatch.finalize(env, self.dir, self.workflow)

    def summary(self) -> str:
        return (self.dir / "summary.md").read_text(encoding="utf-8")

    def test_a_rejected_dispatch_finalizes_as_rejected(self) -> None:
        perf_dispatch.dispatch(environ(request("job", "nope", "quick")), self.dir)
        self.assertEqual(self.finalize("failure"), 0)
        self.assertEqual(self.read("dispatch.json")["status"], "rejected")
        self.assertTrue(self.summary().startswith("## Rejected: `nope`"))
        self.assertIn("unknown job 'nope'", self.summary())
        self.assertIn("> The app and k6 share one GitHub-hosted runner.", self.summary())

    def test_a_passed_workflow_with_evidence_finalizes_as_passed(self) -> None:
        self.dispatch_job()
        self.workflow_evidence(passed=True)
        self.assertEqual(self.finalize("success"), 0)
        self.assertEqual(self.read("dispatch.json")["status"], "passed")
        self.assertTrue(self.summary().startswith("## Passed: http-purchase"))
        self.assertIn("\n\nRun:\n\n- Ref: `refs/heads/main` at `abc123`", self.summary())

    def test_a_passed_step_without_a_k6_summary_fails_the_job(self) -> None:
        self.dispatch_job()
        self.workflow_evidence(passed=True, with_summary=False)
        self.assertEqual(self.finalize("success"), 1)
        record = self.read("dispatch.json")
        self.assertEqual(record["status"], "failed")
        self.assertEqual(
            record["problems"],
            ["step 1 http-purchase passed but left no k6 summary in the evidence"],
        )
        self.assertTrue(self.summary().startswith("## Failed: http-purchase"))

    def test_a_cancelled_job_is_recorded_as_cancelled_without_evidence_errors(self) -> None:
        self.dispatch_job()
        perf_dispatch.stage("execute", self.dir)
        self.assertEqual(self.finalize("cancelled"), 0)
        record = self.read("dispatch.json")
        self.assertEqual((record["status"], record["problems"]), ("cancelled", []))
        # No workflow.json yet, so the heading quotes the form's selection.
        self.assertTrue(self.summary().startswith("## Failed: `http-purchase`"))
        self.assertIn("- The run was cancelled.", self.summary())

    def test_a_stack_failure_after_planning_says_where_the_job_stopped(self) -> None:
        self.dispatch_job()
        write_evidence(plan_workflow(parse_steps(["http-purchase"]), CATALOG), None, self.workflow)
        perf_dispatch.stage("stack", self.dir)
        self.assertEqual(self.finalize("failure"), 0)
        self.assertEqual(self.read("dispatch.json")["status"], "failed")
        self.assertIn(
            "- The GitHub job stopped at the stack stage before any step ran.", self.summary()
        )
        # The plan's steps never ran: they are not "planned" any more.
        self.assertIn("| none | not run | — |", self.summary())
        self.assertNotIn("planned", self.summary())

    def test_a_job_that_stopped_during_execution_does_not_claim_no_step_ran(self) -> None:
        self.dispatch_job()
        perf_dispatch.stage("execute", self.dir)
        self.assertEqual(self.finalize("failure"), 0)
        self.assertNotIn("before any step ran", self.summary())
        self.assertIn(
            "- The GitHub job stopped during the execute stage before the Punch workflow wrote "
            "its evidence (`workflow.json`); files from steps that ran are under "
            "`workflow/step-<n>-<job>/`.",
            self.summary(),
        )

    def test_a_job_that_failed_before_dispatch_still_gets_a_record(self) -> None:
        # Only what _perf-execute.yml gives the finalize step: no form record exists yet.
        env = {
            "GITHUB_ACTOR": "octo",
            "PERF_JOB_STATUS": "failure",
            "PERF_SELECTION": "http-purchase",
        }
        self.assertEqual(perf_dispatch.finalize(env, self.dir, self.workflow), 0)
        record = self.read("dispatch.json")
        self.assertEqual((record["stage"], record["status"]), ("setup", "failed"))
        self.assertTrue(self.summary().startswith("## Failed: `http-purchase`"))
        self.assertIn(
            "- The GitHub job stopped at the setup stage before any step ran.", self.summary()
        )

    def test_finalize_reads_the_workflow_directory_that_dispatch_clears(self) -> None:
        self.dispatch_job()
        self.workflow_evidence(passed=False)
        env = environ(request("job", "http-purchase", "quick"), PERF_JOB_STATUS="failure")
        self.assertEqual(perf_dispatch.finalize(env, self.dir), 0)
        self.assertTrue(self.summary().startswith("## Failed at step 1 http-purchase"))

    # --- publish ----------------------------------------------------------

    def test_publish_appends_the_summary_and_artifact_link(self) -> None:
        self.dispatch_job()
        self.workflow_evidence(passed=True)
        self.finalize("success")
        env = environ(
            {},
            GITHUB_STEP_SUMMARY=str(self.step_summary),
            PERF_ARTIFACT_URL="https://github.com/o/r/actions/runs/42/artifacts/7",
            PERF_ARTIFACT_DIGEST="deadbeef",
        )
        self.assertEqual(perf_dispatch.publish(env, self.dir), 0)
        text = self.step_summary.read_text(encoding="utf-8")
        self.assertTrue(text.startswith("## Passed: http-purchase"))
        self.assertIn(
            "- Artifact: [perf-42-1](https://github.com/o/r/actions/runs/42/artifacts/7), "
            "SHA-256 `deadbeef`",
            text,
        )

    def test_a_passed_run_without_an_uploaded_artifact_is_not_reported_as_passed(self) -> None:
        self.dispatch_job()
        self.workflow_evidence(passed=True)
        self.finalize("success")
        env = environ({}, GITHUB_STEP_SUMMARY=str(self.step_summary))
        self.assertEqual(perf_dispatch.publish(env, self.dir), 1)
        text = self.step_summary.read_text(encoding="utf-8")
        self.assertTrue(text.startswith("## Failed: http-purchase"))
        self.assertIn("- The evidence artifact was not uploaded.", text)
        self.assertNotIn("## Passed", text)

    def test_a_missing_job_summary_still_carries_the_runner_warning(self) -> None:
        env = environ({}, GITHUB_STEP_SUMMARY=str(self.step_summary))
        perf_dispatch.publish(env, self.dir)
        text = self.step_summary.read_text(encoding="utf-8")
        self.assertTrue(text.startswith("## Failed: no job summary was written\n\n"))
        self.assertIn(RUNNER_WARNING, text)

    def test_publish_without_an_artifact_fails(self) -> None:
        env = environ({}, GITHUB_STEP_SUMMARY=str(self.step_summary))
        self.assertEqual(perf_dispatch.publish(env, self.dir), 1)
        self.assertIn("- Artifact: not uploaded", self.step_summary.read_text(encoding="utf-8"))

    def test_the_command_is_registered(self) -> None:
        self.assertIn("perf:dispatch", cli.COMMANDS)


if __name__ == "__main__":
    unittest.main()
