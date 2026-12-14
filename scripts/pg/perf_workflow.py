"""perf:workflow — run repository k6 jobs in order; a step's datasets feed
the steps after it.

    ./dev perf:workflow <job>[:<load>] [<job>[:<load>] ...] [load flags] [--plan]
    ./dev perf:workflow --spec <spec.json> [--plan]

The whole workflow is planned before Docker starts; then each step runs through
the same Punch path as `./dev perf:<job>` (pg.k6runner.execute_k6), with the
shared load flags that Step.run_args builds. A step's load is `auto`, a named
load (`default`, `quick`, `baseline`), a preset stem from
tests/performance/k6/options/, or (from `--spec`) a custom k6 options JSON
beneath that directory or load parameters. The shared load flags (`--quick`,
`--executor ...`) set the last step's load. A step whose data a later step
reads is sized for that reader with Punch's size_producer when its load is
`auto` (resolved from the last step back); any other `auto` step runs
`default`. An unsized writer whose load writes fewer rows than its first
reader reads gets a warning. Browser jobs run a preset's `-browser` variant,
and every browser step's load must stay within MAX_BROWSER_VUS. `none` marks
an empty step; empty steps may only trail.

A step reads each dataset from the latest earlier step that writes it. Only
those writers run with --produce, and an optional dataset that no earlier step
writes uses the scenario's built-in data, so a workflow never reads a file left
by an earlier run. The workflow stops at the first failed step. Evidence lands
in tests/performance/k6/reports/workflow/: workflow.json, summary.md (rendered from
it by render_summary), and each step's log, k6 summary, and HTML report.
"""

from __future__ import annotations

import argparse
import json
import os
import shutil
import time
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Dict, List, Optional, Sequence, Tuple

from pg.ansi import bold, fail, header, info, pass_, warn
from pg.jobs import JOBS
from pg.k6runner import execute_k6
from pg.latency import format_latency
from pg.paths import (
    BFF_PORT,
    PERF_JOBS_DIR,
    PERF_OPTIONS_DIR,
    PERF_REPORTS_DIR,
    REPO_ROOT,
    repo_path,
)
from pg.perf_spec import (
    AUTO,
    CUSTOM,
    PARAMETERS,
    PRESET,
    SpecError,
    StepRequest,
    custom_config_path,
    load_spec,
)

# pg.paths initializes PUNCH_SRC before these public Punch imports.
from punch.catalog import CatalogError, JobCatalog, load_catalog
from punch.execution import DEFAULT_DATA, ExecutionResult
from punch.job import JobError, K6Job, read_k6_config
from punch.load import (
    DEFAULT_LOAD,
    NAMED_LOADS,
    VALUES,
    Load,
    LoadError,
    add_load_arguments,
    config_load,
    load_evidence,
    load_flags,
    load_summary,
    named_load,
    parameters_load,
    parse_parameters,
    peak_vus,
    scenario,
)
from punch.sizing import (
    SizingError,
    SizingPlan,
    rows_needed,
    size_producer,
    sizing_evidence,
    written_rows_warning,
)

EMPTY = "none"
BROWSER_SERVICE = "k6-browser"
BROWSER_SUFFIX = "-browser"
# Starting cap for a browser step: one Chromium per vCPU of a 4-vCPU
# GitHub-hosted runner that also runs the app. Not measured yet.
MAX_BROWSER_VUS = 4
WORKFLOW_REPORTS_DIR = PERF_REPORTS_DIR / "workflow"
METRIC_KEYS = (
    "totalRequests",
    "errorRate",
    "latencyPercentile",
    "latencyMs",
    "p90Ms",
    "checkPassRate",
    "durationMs",
)
OUTCOME_HEADINGS = {
    "passed": "Passed",
    "failed": "Failed",
    "rejected": "Rejected",
    "planned": "Planned",
}
RUNNER_WARNING = (
    "> The app and k6 share one GitHub-hosted runner. Use these results for\n"
    "> regression evidence, not capacity claims. Compare only runs with the same\n"
    "> workload, test data, and environment."
)
# k6 metric names behind each summary column; a browser run reports browser_http_*.
REQUEST_METRICS = ("http_reqs", "browser_http_req_failed")
ERROR_METRICS = ("http_req_failed", "browser_http_req_failed")
LATENCY_METRICS = ("http_req_duration", "browser_http_req_duration")
CHECK_METRICS = ("checks",)


def _presets(options_dir: Path) -> List[str]:
    """Every preset stem directly beneath `options_dir` that is not a browser variant."""
    return sorted(
        path.stem for path in options_dir.glob("*.json") if not path.stem.endswith(BROWSER_SUFFIX)
    )


def shapes(options_dir: Path = PERF_OPTIONS_DIR) -> Tuple[str, ...]:
    """The loads a `<job>:<load>` step names: `auto`, the named loads, then the presets."""
    return (AUTO, *NAMED_LOADS, *_presets(options_dir))


def browser_shapes(options_dir: Path = PERF_OPTIONS_DIR) -> Tuple[str, ...]:
    """Presets with a `-browser` twin, the only presets a browser step can run."""
    return tuple(
        stem
        for stem in _presets(options_dir)
        if (options_dir / f"{stem}{BROWSER_SUFFIX}.json").is_file()
    )


def _count(number: int, noun: str) -> str:
    return f"{number} {noun}" if number == 1 else f"{number} {noun}s"


def _and(items: Sequence[str]) -> str:
    return items[0] if len(items) == 1 else f"{', '.join(items[:-1])} and {items[-1]}"


def _request_step(job: str, load: str) -> StepRequest:
    """A step request for `load`: auto, a named load (its own mode), or a preset stem."""
    if load == AUTO:
        return StepRequest(job)
    if load in NAMED_LOADS:
        return StepRequest(job, load)
    return StepRequest(job, PRESET, load)


def parse_steps(raw: Sequence[str]) -> List[StepRequest]:
    """`<job>[:<load>]` items as step requests; the load defaults to auto."""
    steps: List[StepRequest] = []
    for item in raw:
        job, _, load = item.partition(":")
        steps.append(_request_step(job.strip(), load.strip() or AUTO))
    return steps


def request_from_arguments(
    args: argparse.Namespace, job_name: str, options_dir: Path = PERF_OPTIONS_DIR
) -> Optional[StepRequest]:
    """The last step's request from the shared load flags; None when none was given.

    `--config` takes a named load, a preset stem, or a JSON beneath
    `options_dir` (relative to it, or a file path inside it)."""
    given: Dict[str, str] = {}
    for value in VALUES:
        text = getattr(args, value.flag[2:].replace("-", "_"), None)
        if text is not None:
            given[value.key] = text
    if args.executor is None and given:
        flags = ", ".join(value.flag for value in VALUES if value.key in given)
        raise LoadError(f"{flags} requires --executor")
    if args.quick:
        return _request_step(job_name, "quick")
    if args.baseline:
        return _request_step(job_name, "baseline")
    if args.executor is not None:
        return StepRequest(job_name, PARAMETERS, parameters={"executor": args.executor, **given})
    if args.config is None:
        return None
    if not args.config.endswith(".json"):
        return _request_step(job_name, args.config)
    path, root = Path(args.config), options_dir.resolve()
    if path.is_file() and path.resolve().is_relative_to(root):
        return StepRequest(job_name, CUSTOM, path.resolve().relative_to(root).as_posix())
    return StepRequest(job_name, CUSTOM, args.config)


@dataclass
class Step:
    number: int
    job: K6Job
    request: StepRequest
    # What the step runs; None until an auto step is resolved.
    load: Optional[Load] = None
    sizing: Optional[SizingPlan] = None
    sized_for: Optional[int] = None
    produce: List[str] = field(default_factory=list)
    # dataset -> number of the step that writes it
    reads: Dict[str, int] = field(default_factory=dict)
    # optional datasets left on the scenario's built-in data
    defaults: List[str] = field(default_factory=list)
    # dataset -> numbers of the later steps that read it from this step
    readers: Dict[str, List[int]] = field(default_factory=dict)
    # dataset -> rows its first reader reads, when estimable
    rows_needed: Dict[str, int] = field(default_factory=dict)

    @property
    def name(self) -> str:
        return self.job.name

    @property
    def browser(self) -> bool:
        return self.job.compose_service == BROWSER_SERVICE

    def label(self) -> str:
        """The plan's load text: the preset or custom file, the sizing, or the load summary."""
        mode = self.request.mode
        if mode == CUSTOM:
            return f"custom: {self.request.value}"
        if self.load is None:
            return mode
        if mode == PRESET:
            # A browser step names the `-browser` twin it runs.
            return self.load.config.stem
        if self.sizing is not None:
            return (
                f"auto: sized for step {self.sized_for} "
                f"({_count(self.sizing.iterations, 'iteration')}, {_count(self.sizing.vus, 'VU')})"
            )
        summary = load_summary(self.load)
        return f"{AUTO}: {summary}" if mode == AUTO else summary

    def data_label(self) -> str:
        parts = [f"reads {dataset} from step {writer}" for dataset, writer in self.reads.items()]
        parts += [f"{dataset}: built-in default" for dataset in self.defaults]
        parts += [f"writes {dataset}" for dataset in self.produce]
        return "; ".join(parts) or "none"

    def run_args(self) -> List[str]:
        """The `./dev perf:<job>` arguments for this step: its load flags and data."""
        assert self.load is not None, "plan the workflow before running its steps"
        args = load_flags(self.load)
        for dataset in self.produce:
            args += ["--produce", dataset]
        for dataset in self.defaults:
            args += ["--data", f"{dataset}={DEFAULT_DATA}"]
        return args


@dataclass
class Plan:
    steps: List[Step]
    errors: List[str] = field(default_factory=list)
    warnings: List[str] = field(default_factory=list)
    # The jobs the run asked for, in order, including any the plan rejected.
    requested: List[str] = field(default_factory=list)


def _preset_load(job: K6Job, stem: str, options_dir: Path) -> Load:
    """A preset's load; a browser job runs the preset's `-browser` twin."""
    if stem not in _presets(options_dir):
        raise LoadError(f"unknown load {stem!r}; use one of: {', '.join(shapes(options_dir))}")
    if job.compose_service != BROWSER_SERVICE:
        return config_load(options_dir / f"{stem}.json")
    twin = options_dir / f"{stem}{BROWSER_SUFFIX}.json"
    if not twin.is_file():
        raise LoadError(
            f"a browser job has no {stem} preset; use one of: "
            f"{', '.join(browser_shapes(options_dir))}"
        )
    return config_load(twin)


def _parameters_load(parameters: Dict[str, Any]) -> Load:
    """A spec's parameters (an executor plus string or integer values) as a load."""
    raw = {key: str(value) for key, value in parameters.items() if key != "executor"}
    return parameters_load(parse_parameters(str(parameters.get("executor")), raw))


def _request_load(request: StepRequest, job: K6Job, options_dir: Path) -> Optional[Load]:
    """The load a non-auto request names; None for auto, which planning resolves."""
    if request.mode == AUTO:
        return None
    if request.mode in NAMED_LOADS:
        return named_load(request.mode, job)
    if request.mode == PRESET:
        return _preset_load(job, request.value or "", options_dir)
    if request.mode == CUSTOM:
        return config_load(custom_config_path(request.value or "", options_dir))
    return _parameters_load(request.parameters or {})


def _select_steps(
    entries: Sequence[StepRequest], catalog: JobCatalog, options_dir: Path, plan: Plan
) -> None:
    """Check names, loads, and gaps; fill plan.steps with the non-empty steps."""
    last = max((index for index, entry in enumerate(entries) if entry.job != EMPTY), default=-1)
    if last < 0:
        plan.errors.append("no job selected; step 1 needs one")
        return
    for index, entry in enumerate(entries):
        number, name = index + 1, entry.job
        if index > last:
            if entry.mode != AUTO:
                plan.warnings.append(
                    f"step {number} is empty; its load {entry.value or entry.mode} is ignored"
                )
            continue
        if name == EMPTY:
            plan.errors.append(
                f"step {number} is empty but step {last + 1} is set; "
                "fill steps from step 1 without gaps"
            )
            continue
        job = catalog.jobs.get(name)
        if job is None:
            plan.errors.append(
                f"step {number}: unknown job {name!r}; " f"known: {', '.join(sorted(catalog.jobs))}"
            )
            continue
        try:
            load = _request_load(entry, job, options_dir)
        except (LoadError, SpecError) as error:
            plan.errors.append(f"step {number} {name}: {error}")
            continue
        plan.steps.append(Step(number, job, entry, load))


def _link_data(catalog: JobCatalog, plan: Plan) -> None:
    """Point each read at the latest earlier writer; writers produce only what is read."""
    writers: Dict[str, Step] = {}
    for step in plan.steps:
        data = step.job.data
        if data is None:
            continue
        for dataset in data.requires:
            writer = writers.get(dataset)
            if writer is None:
                producers = " or ".join(catalog.producers_of(dataset)) or "a producer"
                plan.errors.append(
                    f"step {step.number} {step.name} reads {dataset}; no earlier step writes it. "
                    f"Put {producers} before step {step.number}"
                )
                continue
            step.reads[dataset] = writer.number
            writer.readers.setdefault(dataset, []).append(step.number)
        for dataset in data.optional:
            writer = writers.get(dataset)
            if writer is None:
                step.defaults.append(dataset)
                continue
            step.reads[dataset] = writer.number
            writer.readers.setdefault(dataset, []).append(step.number)
        for product in data.produces:
            writers[product.dataset] = step
    for step in plan.steps:
        data = step.job.data
        if data is None:
            continue
        step.produce = [p.dataset for p in data.produces if p.dataset in step.readers]
        for dataset, readers in step.readers.items():
            if len(readers) > 1:
                plan.warnings.append(
                    f"steps {_and([str(n) for n in readers])} read {dataset} "
                    f"from step {step.number}; its rows are reused"
                )


def _sizing_reader(step: Step, by_number: Dict[int, Step]) -> Optional[Step]:
    """The first later step that reads this step's data and is one of its targets."""
    data = step.job.data
    candidates: List[Step] = []
    for dataset, readers in step.readers.items():
        product = data.product(dataset) if data is not None else None
        targets = product.targets if product is not None else ()
        candidates += [by_number[n] for n in readers if by_number[n].name in targets]
    return min(candidates, key=lambda reader: reader.number, default=None)


def _load_owner(reader: Step, by_number: Dict[int, Step]) -> Step:
    """The step whose load sets `reader`'s size: follow each auto reader to its own
    reader, sized or not, until a step with a load of its own or no reader."""
    while reader.request.mode == AUTO:
        following = _sizing_reader(reader, by_number)
        if following is None:
            break
        reader = following
    return reader


def _resolve_loads(catalog: JobCatalog, plan: Plan) -> None:
    """Resolve each auto step's load from the last step back, sizing auto writers;
    then estimate the rows each reader reads and warn about unsized shortfalls."""
    by_number = {step.number: step for step in plan.steps}
    for step in reversed(plan.steps):
        if step.request.mode != AUTO:
            continue  # resolved when the step was selected
        step.load = DEFAULT_LOAD
        reader = _sizing_reader(step, by_number)
        if reader is None:
            continue
        try:
            # A reader is later, so its load is already resolved.
            sizing = size_producer(step.job, reader.name, catalog, reader.load)
        except (SizingError, LoadError) as error:
            plan.warnings.append(
                f"step {step.number} {step.name}: not sized for step {reader.number} "
                f"({error}); it runs default"
            )
            continue
        step.sizing, step.sized_for, step.load = sizing, reader.number, sizing.load
        if step.browser and sizing.vus > MAX_BROWSER_VUS:
            owner = _load_owner(reader, by_number)
            plan.errors.append(
                f"step {step.number} {step.name}: sized for step {reader.number} "
                f"{reader.name} at {reader.label()}, it needs {sizing.vus} browser "
                f"VUs; the cap is {MAX_BROWSER_VUS}. Pick a smaller load for step "
                f"{owner.number} {owner.name}"
            )
    for step in plan.steps:
        for dataset, readers in step.readers.items():
            reader = by_number[readers[0]]
            try:
                step.rows_needed[dataset] = rows_needed(reader.job, reader.load)
            except SizingError:
                pass
        if step.sizing is None and step.readers:
            first = by_number[min(n for readers in step.readers.values() for n in readers)]
            warning = written_rows_warning(step.job, step.load, first.job, first.load)
            if warning is not None:
                plan.warnings.append(warning.removeprefix("[punch] warning: "))


def _runs_chromium(config: Dict[str, Any]) -> bool:
    """k6/browser needs options.browser.type on every scenario; top-level
    shortcuts (vus, iterations, stages) have nowhere to set it."""
    scenarios = config.get("scenarios")
    if not isinstance(scenarios, dict) or not scenarios:
        return False
    for entry in scenarios.values():
        options = entry.get("options") if isinstance(entry, dict) else None
        browser = options.get("browser") if isinstance(options, dict) else None
        if not isinstance(browser, dict) or not isinstance(browser.get("type"), str):
            return False
    return True


def _load_options(load: Load) -> Dict[str, Any]:
    """The k6 options a load runs: its JSON file, or one scenario of its parameters."""
    if load.parameters is not None:
        return {"scenarios": {"default": scenario(load.parameters)}}
    assert load.config is not None
    return read_k6_config(load.config)


def _check_browser_vus(plan: Plan) -> None:
    """Every unsized browser step's load runs Chromium within MAX_BROWSER_VUS."""
    for step in plan.steps:
        if not step.browser or step.sizing is not None:
            continue  # a sized step was checked when it was sized
        try:
            options = _load_options(step.load)
        except JobError as error:
            plan.errors.append(f"step {step.number} {step.name}: {error}")
            continue
        if step.request.mode == CUSTOM and not _runs_chromium(options):
            plan.errors.append(
                f"step {step.number} {step.name}: {step.label()} must set "
                "options.browser.type on every scenario; see "
                "tests/performance/k6/options/1-iteration-browser.json"
            )
            continue
        try:
            peak = peak_vus(options)
        except LoadError as error:
            plan.errors.append(
                f"step {step.number} {step.name}: cannot tell how many browser VUs "
                f"{step.label()} runs ({error}); the cap is {MAX_BROWSER_VUS}"
            )
            continue
        if peak > MAX_BROWSER_VUS:
            plan.errors.append(
                f"step {step.number} {step.name}: {step.label()} runs up to {peak} "
                f"browser VUs; the cap is {MAX_BROWSER_VUS}"
            )


def plan_workflow(
    entries: Sequence[StepRequest],
    catalog: JobCatalog,
    options_dir: Path = PERF_OPTIONS_DIR,
) -> Plan:
    """Validate and size a list of step requests without running it."""
    plan = Plan(steps=[], requested=[entry.job for entry in entries if entry.job != EMPTY])
    _select_steps(entries, catalog, options_dir, plan)
    if not plan.errors:
        _link_data(catalog, plan)
    if not plan.errors:
        _resolve_loads(catalog, plan)
        _check_browser_vus(plan)
    return plan


@dataclass
class StepRecord:
    step: Step
    status: str  # passed | failed | skipped
    exit_code: Optional[int] = None
    failure: Optional[str] = None
    rows: Dict[str, int] = field(default_factory=dict)
    metrics: Dict[str, Any] = field(default_factory=dict)
    # The k6 summary's threshold results ({metric, expression, ok}) and emitted metric names.
    thresholds: List[Dict[str, Any]] = field(default_factory=list)
    emitted: Optional[List[str]] = None
    # The copied k6 summary (relative to the repository root when inside it); None if none.
    summary: Optional[str] = None
    seconds: float = 0.0


def _relative(path: Path) -> str:
    try:
        return path.resolve().relative_to(REPO_ROOT).as_posix()
    except ValueError:
        return str(path)


def _fresh(path: Path, started: float) -> bool:
    # One second of slack for file systems with coarse timestamps.
    return path.is_file() and path.stat().st_mtime >= started - 1


def _collect_evidence(record: StepRecord, started: float, reports_dir: Path) -> None:
    """Copy the step's log, k6 summary, and HTML report into the workflow directory,
    then read the summary's metrics, threshold results, and emitted metric names."""
    step = record.step
    target = reports_dir / f"step-{step.number}-{step.name}"
    sources = [PERF_REPORTS_DIR / "logs" / f"k6-{step.name}.log"]
    summary = step.job.summary_output.path if step.job.summary_output else None
    if summary is not None:
        sources += [summary, summary.with_name(f"{step.name}-report.html")]
    for source in sources:
        if _fresh(source, started):
            target.mkdir(parents=True, exist_ok=True)
            shutil.copy2(source, target / source.name)
    if summary is None or not _fresh(summary, started):
        return
    try:
        values = json.loads(summary.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return
    if not isinstance(values, dict):
        return
    record.summary = _relative(target / summary.name)
    record.metrics = {key: values[key] for key in METRIC_KEYS if key in values}
    record.thresholds = [item for item in values.get("thresholds", []) if isinstance(item, dict)]
    emitted = values.get("emittedMetrics")
    record.emitted = [str(name) for name in emitted] if isinstance(emitted, list) else None


def _record(step: Step, code: int, result: Optional[ExecutionResult]) -> StepRecord:
    record = StepRecord(step, "passed" if code == 0 else "failed", exit_code=code)
    if result is not None:
        record.exit_code = result.child_exit_code if result.child_exit_code is not None else code
        record.failure = result.failure
        record.rows = {dataset.dataset: dataset.record_count for dataset in result.datasets}
    elif code != 0:
        record.failure = "could not prepare the job"
    return record


def _shortfall(record: StepRecord, plan: Plan) -> None:
    step = record.step
    for dataset, needed in step.rows_needed.items():
        rows = record.rows.get(dataset, 0)
        if rows < needed:
            reader = step.readers[dataset][0]
            message = (
                f"step {step.number} {step.name} wrote {_count(rows, dataset + ' row')}; "
                f"step {reader} reads {needed}, so rows repeat"
            )
            plan.warnings.append(message)
            warn(message)


def _failure_message(record: StepRecord) -> str:
    """The step's failure reason, then the k6 thresholds that failed."""
    message = record.failure or f"exit code {record.exit_code}"
    failed = [
        f"{item.get('metric')} {item.get('expression')}"
        for item in record.thresholds
        if not item.get("ok")
    ]
    if failed:
        message += "; thresholds failed: " + ", ".join(failed)
    return message


def run_workflow(plan: Plan, reports_dir: Path = WORKFLOW_REPORTS_DIR) -> int:
    """Run every planned step in order; stop at the first failure."""
    records: List[StepRecord] = []
    exit_code = 0
    total = len(plan.steps)
    for step in plan.steps:
        if exit_code != 0:
            records.append(StepRecord(step, "skipped"))
            continue
        args = step.run_args()
        header(f"Workflow step {step.number}/{total}: {step.name}")
        info(f"Same as: ./dev perf:{step.name} {' '.join(args)}".rstrip())
        print()
        started = time.time()
        code, result = execute_k6(
            step.name, args, default_port=JOBS.get(step.name, BFF_PORT), interactive=False
        )
        record = _record(step, code, result)
        record.seconds = round(time.time() - started, 1)
        _collect_evidence(record, started, reports_dir)
        if record.status == "passed":
            _shortfall(record, plan)
        else:
            annotate(
                [_failure_message(record)], [], f"Punch step {step.number}/{total}: {step.name}"
            )
        records.append(record)
        exit_code = code
    write_evidence(plan, records, reports_dir)
    print()
    if exit_code == 0:
        pass_(f"Workflow passed: {total} step{'' if total == 1 else 's'}.")
    else:
        failed = next(record for record in records if record.status == "failed")
        fail(f"Workflow failed at step {failed.step.number} {failed.step.name}.")
    info(f"Evidence: {_relative(reports_dir)}/")
    print()
    return exit_code


def _md(text: Any) -> str:
    """Table-safe text: a pipe would end the cell."""
    return str(text).replace("|", "\\|").replace("\n", " ")


def _ran(step: Dict[str, Any]) -> bool:
    return step.get("status") in ("passed", "failed")


def _metric_cell(step: Dict[str, Any], key: str, names: Sequence[str], text) -> str:
    if not _ran(step):
        return "—"
    if not step.get("summary"):
        return "no summary"
    emitted, metrics = step.get("emittedMetrics"), step.get("metrics") or {}
    if key not in metrics or (emitted is not None and not any(n in emitted for n in names)):
        return "not emitted"
    return text(metrics[key])


def _gate_cell(step: Dict[str, Any]) -> str:
    if not _ran(step):
        return "—"
    if not step.get("summary"):
        return "no summary"
    thresholds = step.get("thresholds") or []
    if not thresholds:
        return "none defined"
    failed = [item for item in thresholds if not item.get("ok")]
    if failed:
        return "failed: " + ", ".join(
            f"`{_md(item.get('metric'))}` {_md(item.get('expression'))}" for item in failed
        )
    return f"held ({len(thresholds)})"


def _status_cell(step: Dict[str, Any], outcome: str) -> str:
    status = step.get("status")
    if status is None:
        # A planned step that the finished run never reached did not run.
        return outcome if outcome in ("rejected", "planned") else "not run"
    if status == "skipped":
        return "skipped: an earlier step failed"
    if status == "failed":
        reason = step.get("failure") or "exit code {}".format(step.get("exitCode"))
        return f"**failed**: {_md(reason)}"
    return "passed"


def _data_cell(step: Dict[str, Any]) -> str:
    rows = step.get("rows") or {}
    written = [_count(count, f"{dataset} row") for dataset, count in rows.items()]
    return _md("; ".join([step.get("data") or "none", *written]))


def _step_row(step: Dict[str, Any], outcome: str) -> str:
    metrics = step.get("metrics") or {}
    latency_key = (
        "latencyMs" if "latencyPercentile" in metrics and "latencyMs" in metrics else "p90Ms"
    )
    cells = [
        str(step["step"]),
        f"`{step['job']}`",
        _md(step.get("config", "")),
        _data_cell(step),
        _status_cell(step, outcome),
        "{:.1f} s".format(step.get("seconds", 0.0)) if _ran(step) else "—",
        _metric_cell(step, "totalRequests", REQUEST_METRICS, lambda v: f"{v:,}"),
        _metric_cell(step, "errorRate", ERROR_METRICS, lambda v: f"{v * 100:.2f}%"),
        _metric_cell(step, latency_key, LATENCY_METRICS, lambda _: format_latency(metrics)),
        _metric_cell(step, "checkPassRate", CHECK_METRICS, lambda v: f"{v * 100:.2f}%"),
        _gate_cell(step),
    ]
    return "| " + " | ".join(cells) + " |"


def _details(evidence: Dict[str, Any]) -> List[str]:
    lines: List[str] = []
    thresholds = [
        f"- Step {step['step']} `{step['job']}`: `{item.get('metric')}` "
        f"{item.get('expression')} {'held' if item.get('ok') else 'failed'}"
        for step in evidence.get("steps", [])
        for item in step.get("thresholds") or []
    ]
    if thresholds:
        lines += ["Thresholds:", "", *thresholds, ""]
    warnings = evidence.get("warnings") or []
    if warnings:
        lines += ["Warnings:", "", *[f"- {message}" for message in warnings], ""]
    return lines or ["- No thresholds evaluated and no warnings.", ""]


def render_summary(
    evidence: Dict[str, Any],
    *,
    outcome: Optional[str] = None,
    notes: Sequence[str] = (),
    runner_warning: bool = False,
) -> str:
    """Markdown for a workflow evidence record (workflow.json): the heading names the
    outcome, one row per step, then errors, the runner warning, and details."""
    outcome = outcome or evidence["outcome"]
    steps = evidence.get("steps", [])
    names = evidence.get("jobs") or [step["job"] for step in steps]
    sequence = " → ".join(names) or "no job"
    heading = OUTCOME_HEADINGS[outcome]
    failed = next((step for step in steps if step.get("status") == "failed"), None)
    if outcome == "failed" and failed is not None:
        heading += f" at step {failed['step']} {failed['job']}"
    lines = [f"## {heading}: {_md(sequence)}", ""]
    if notes:
        lines += [*[f"- {note}" for note in notes], ""]
    if steps:
        lines += [
            "| Step | Job | Load | Data | Status | Duration | Requests | Errors | Latency "
            "| Checks | Thresholds |",
            "| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |",
            *[_step_row(step, outcome) for step in steps],
            "",
        ]
    errors = evidence.get("errors") or []
    if errors:
        lines += ["Errors:", "", *[f"- {error}" for error in errors], ""]
    if runner_warning:
        lines += [RUNNER_WARNING, ""]
    lines += ["### Details", "", *_details(evidence)]
    return "\n".join(lines)


def _step_evidence(step: Step, record: Optional[StepRecord]) -> Dict[str, Any]:
    entry: Dict[str, Any] = {
        "step": step.number,
        "job": step.name,
        "request": step.request.mode,
        "customConfig": step.request.value if step.request.mode == CUSTOM else None,
        "config": step.label(),
        "load": load_evidence(step.load) if step.load is not None else None,
        "data": step.data_label(),
        "produce": step.produce,
        "reads": step.reads,
        "defaults": step.defaults,
    }
    if record is not None:
        entry.update(
            status=record.status,
            exitCode=record.exit_code,
            failure=record.failure,
            rows=record.rows,
            metrics=record.metrics,
            thresholds=record.thresholds,
            emittedMetrics=record.emitted,
            summary=record.summary,
            seconds=record.seconds,
        )
        if step.sizing is not None and record.status != "skipped":
            entry["sizing"] = sizing_evidence(step.sizing, record.rows)
    return entry


def _outcome(plan: Plan, records: Optional[List[StepRecord]]) -> str:
    if plan.errors:
        return "rejected"
    if records is None:
        return "planned"
    return "failed" if any(record.status == "failed" for record in records) else "passed"


def write_evidence(plan: Plan, records: Optional[List[StepRecord]], reports_dir: Path) -> None:
    """workflow.json (the workflow's evidence record) and summary.md (rendered from it)."""
    by_step = {record.step.number: record for record in records or []}
    outcome = _outcome(plan, records)
    evidence = {
        "outcome": outcome,
        "passed": None if records is None else outcome == "passed",
        "jobs": plan.requested,
        "steps": [_step_evidence(step, by_step.get(step.number)) for step in plan.steps],
        "errors": plan.errors,
        "warnings": plan.warnings,
    }
    reports_dir.mkdir(parents=True, exist_ok=True)
    (reports_dir / "workflow.json").write_text(
        json.dumps(evidence, indent=2) + "\n", encoding="utf-8"
    )
    (reports_dir / "summary.md").write_text(
        render_summary(evidence, runner_warning=os.environ.get("GITHUB_ACTIONS") == "true"),
        encoding="utf-8",
    )


def annotate(errors: Sequence[str], warnings: Sequence[str], title: str) -> None:
    """GitHub Actions annotations, so a rejected run or a failed step shows on the run page."""
    if os.environ.get("GITHUB_ACTIONS") != "true":
        return
    # A property value also escapes ":" and ",", which would end it.
    title = (
        title.replace("%", "%25")
        .replace("\r", "%0D")
        .replace("\n", "%0A")
        .replace(":", "%3A")
        .replace(",", "%2C")
    )
    for level, messages in (("error", errors), ("warning", warnings)):
        for message in messages:
            escaped = message.replace("%", "%25").replace("\r", "%0D").replace("\n", "%0A")
            print(f"::{level} title={title}::{escaped}", flush=True)


def _print_plan(plan: Plan) -> None:
    header("Punch workflow plan")
    for step in plan.steps:
        info(f"step {step.number}  {bold(step.name)}  {step.label()}  ({step.data_label()})")
    for message in plan.warnings:
        warn(message)
    for message in plan.errors:
        fail(message)
    print()


def _plan_spec(path: Path, catalog: JobCatalog) -> Plan:
    try:
        entries = load_spec(path)
    except SpecError as error:
        return Plan(steps=[], errors=[f"spec {_relative(path)}: {error}"])
    return plan_workflow(entries, catalog)


def run(args: Sequence[str]) -> int:
    parser = argparse.ArgumentParser(
        prog="./dev perf:workflow",
        description="Run k6 jobs in order; each step's datasets feed the steps after it.",
    )
    parser.add_argument(
        "steps",
        nargs="*",
        metavar="JOB[:LOAD]",
        help=f"A job and its load ({', '.join(shapes())}; default auto). "
        f"'{EMPTY}' marks an empty trailing step. The load flags set the last step's load.",
    )
    parser.add_argument(
        "--spec",
        metavar="PATH",
        help="Plan and run a spec.json (what perf:dispatch writes) instead of positional "
        "steps; a relative PATH is read from the repository root.",
    )
    parser.add_argument(
        "--plan",
        action="store_true",
        help="Validate and size the workflow, write its summary, and stop before Docker.",
    )
    add_load_arguments(parser)
    parsed = parser.parse_args(list(args))
    if parsed.spec and parsed.steps:
        parser.error("--spec replaces positional steps; give one or the other")
    if not parsed.spec and not parsed.steps:
        parser.error("give at least one JOB[:LOAD], or --spec PATH")
    entries = parse_steps(parsed.steps)
    filled = [index for index, entry in enumerate(entries) if entry.job != EMPTY]
    try:
        request = request_from_arguments(parsed, entries[filled[-1]].job if filled else EMPTY)
    except LoadError as error:
        parser.error(str(error))
    if request is not None and parsed.spec:
        parser.error("the load flags conflict with --spec; a spec sets every step's load")
    if request is not None and filled:
        last = parsed.steps[filled[-1]]
        if last.partition(":")[2].strip():
            parser.error(
                f"the load flags set the last step's load and conflict with {last}; "
                "drop the suffix or the flags"
            )
        entries[filled[-1]] = request
    try:
        catalog = load_catalog(PERF_JOBS_DIR)
        if parsed.spec:
            plan = _plan_spec(repo_path(parsed.spec), catalog)
        else:
            plan = plan_workflow(entries, catalog)
    except (CatalogError, JobError) as error:
        fail(f"Could not plan the workflow: {error}")
        return 1
    shutil.rmtree(WORKFLOW_REPORTS_DIR, ignore_errors=True)
    _print_plan(plan)
    annotate(plan.errors, plan.warnings, "Punch workflow")
    if plan.errors or parsed.plan:
        write_evidence(plan, None, WORKFLOW_REPORTS_DIR)
        return 1 if plan.errors else 0
    return run_workflow(plan)
