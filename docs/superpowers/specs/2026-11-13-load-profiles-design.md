# Load profiles design

## Status

Direction approved in conversation on 2026-11-13: three named loads
(`default`, `quick`, `baseline`), a step-by-step load builder in the Punch
menu, the same parameters as flags on `./dev perf:<job>` and
`./dev perf:workflow`, and GitHub forms that offer two loads, `quick` and
`baseline`.
The written details await review before implementation planning.

## Decision

Every Punch run applies exactly one load, chosen in one of three ways:

1. A named load. `default` is k6's own default (1 VU, 1 iteration). `quick`
   is 1 VU sharing 5 iterations, for checking that the pipeline works.
   `baseline` is the job's own meaningful load profile, one JSON file per job.
2. Load parameters. The menu asks for them step by step, or the operator
   passes them as flags. Punch hands them to k6 as `PUNCH_LOAD_*` environment
   variables, and one shared TypeScript function in Punch turns them into the
   scenario.
3. A k6 options JSON. Baselines, today's presets, and committed custom
   configs keep reaching k6 through `k6 run --config`, unchanged.

Data sizing stops generating JSON. A sized producer run is a set of load
parameters, and Punch reads a target's load from the same model whether it
came from parameters or from a JSON. Three executors that sizing rejects today
as "not estimable" become estimable.

## Problem

Every repository job points `spec.k6.config` at the same shared preset:
`5-iterations.json` for the seven HTTP jobs and `5-iterations-browser.json`
for the two browser jobs (`grep -n "config:" tests/performance/k6/jobs/*.yaml`
at `72aa2fd`). A job therefore has no load of its own. The only load a job
runs without extra input is a 5-iteration check, and no file records what a
meaningful run of that job looks like.

A load that no preset covers needs a new JSON file. The menu offers only
`Job default` and the files in `tests/performance/k6/options/`
(`vendor/punch/src/punch/menu.py`, `_choose_options`). Running
`http-orders` at 20 iterations per second for two minutes means writing and
committing a JSON first.

Data sizing edits JSON. `size_producer` copies the producer's
`spec.k6.config`, replaces its execution with `shared-iterations`, and
`write_producer_config` writes the result to
`vendor/punch/reports/state/k6-config-<job>.json`
(`vendor/punch/src/punch/sizing.py`, `producer_config` and
`write_producer_config`). Sizing reads a target's shape only for
`shared-iterations`, `per-vu-iterations`, and `constant-vus`
(`ESTIMABLE_EXECUTORS`); a target on an arrival-rate or ramping executor
fails with "is not estimable".

Browser jobs need a second copy of every preset. k6 starts Chromium only
when the scenario carries `options.browser.type`, so
`5-iterations-browser.json` repeats `5-iterations.json` with that one key,
and `scripts/pg/perf_workflow.py` maps each preset to its `-browser` twin.

## Goals

- Every job declares a baseline: the load its scenario is normally tested
  at.
- A run with no load input applies k6's default, the same as a plain
  `k6 run` of the script.
- `quick` is one definition that works for HTTP and browser jobs.
- The menu builds any single-scenario load step by step, asking only the
  questions the chosen executor needs.
- `./dev perf:<job>`, `./dev perf:workflow`, and `punch run` accept the same
  load parameters as flags.
- Sizing produces load parameters instead of a generated JSON, and can size
  for `constant-arrival-rate`, `ramping-arrival-rate`, and `ramping-vus`
  targets.
- Every existing preset and custom config still runs with `--config`.
- Evidence records the load k6 applied, as reported by the script, and a
  run fails when a script ignores the parameters it was given.

## Non-goals

- Operator-entered load parameters, presets, and custom configs on GitHub.
  The forms offer the named loads `quick` and `baseline` only.
- Load parameters on the Kubernetes runtime. It keeps taking named loads and
  preset names.
- Multi-scenario loads from parameters. A run with two scenarios still needs
  a JSON, and sizing still rejects it.
- Changing thresholds, tags, `handleSummary` output other than the added load
  record, dataset contracts, or the browser VU cap.
- Moving the `./dev perf:workflow` planner from `scripts/pg/perf_workflow.py`
  into Punch. Both planners change; merging them is a separate decision.
- Migrating Punch's bundled fixture jobs (`vendor/punch/jobs/k6/`). Their
  scripts keep exporting their own `vus` and `duration`.

## Terms

| Term | Meaning |
| --- | --- |
| Load | The one k6 scenario, or k6 options JSON, a run applies. |
| Named load | `default`, `quick`, or `baseline`. Reserved names, accepted everywhere a load is chosen. |
| Load parameters | An executor plus the values it needs, carried as `PUNCH_LOAD_*` variables. |
| Baseline | A job's own k6 options JSON, named by `spec.k6.baseline`. |
| Preset | A file directly beneath `tests/performance/k6/options/`, chosen by stem with `--config <stem>`. |
| Custom config | A file beneath `tests/performance/k6/options/custom/`. |
| Executor | k6's scheduling model for a scenario, one of six (`k6 x docs using-k6/scenarios/executors`). |

The spec document already uses `mode` for its load kinds (`auto`, `preset`,
`custom` in `scripts/pg/perf_spec.py`). The parameter that picks a k6
executor is therefore called `executor` everywhere, never `mode`.

## Named loads

| Name | Load | Defined in | Chosen by |
| --- | --- | --- | --- |
| `default` | `per-vu-iterations`, 1 VU, 1 iteration, `maxDuration: 10m` | The shared TypeScript function, equal to k6's built-in default | No load input; `--config default`; menu `Default` |
| `quick` | `shared-iterations`, 1 VU, 5 iterations, `maxDuration: 5m` | Punch, as load parameters | `--quick`; `<job>:quick`; menu `Quick check`; GitHub |
| `baseline` | The job's own profile | `spec.k6.baseline`, one JSON per job | `--baseline`; `<job>:baseline`; menu `Baseline`; GitHub |

`default` matches k6 exactly. A script without options prints
`default: 1 iterations for each of 1 VUs (maxDuration: 10m0s, gracefulStop: 30s)`
(measured on local k6 v2.3.0 on 2026-11-13). The shared function returns that
scenario explicitly rather than nothing, so a browser job's default run also
starts Chromium. A plain `k6 run dist/<job>.js` outside Punch gets the same
single iteration.

`quick` keeps today's `5-iterations.json` shape, including the `5m`
`maxDuration` that every sized job's `maxSeconds: 270` comment refers to.
Punch owns it as parameters, so the browser twin is unnecessary.

The three names are reserved. The job loader rejects a preset file named
`default.json`, `quick.json`, or `baseline.json` beneath the options
directory, so a stem can never shadow a named load.

## Baseline contract

`spec.k6.baseline` replaces `spec.k6.config` in the `K6Job` schema
(`vendor/punch/src/punch/job.py`, `K6_KEYS`). It is a path beneath
`spec.workingDirectory` to a JSON object, validated at load time exactly as
`spec.k6.config` is today. The key is optional in Punch; a job without it
rejects `--baseline` with a message naming the key. A job YAML that still
uses `spec.k6.config` fails to load with a message naming `spec.k6.baseline`,
following the clean-break rule of the 2026-10-18 terminology change.

Repository baselines live at `tests/performance/k6/options/baseline/<job>.json`,
one per job. A repository test requires all nine jobs to declare one. A
browser job's baseline carries `options.browser.type: "chromium"` in its
scenario, because a JSON load reaches k6 unchanged.

The baselines below are starting values, not measurements. Each row's
rationale is a judgment from k6's test-type guidance
(`k6 x docs testing-guides/test-types`) and the measured `iterationSeconds`
in each job YAML. The builder runs every baseline once against the local
stack and adjusts a value only when the run fails its thresholds for
capacity reasons, recording the run in the implementation evidence.

| Job | Executor | Values | Rationale |
| --- | --- | --- | --- |
| `http-purchase` | `ramping-vus` | start 0; `30s:5,2m:5,30s:0` | k6's average-load shape for the main journey |
| `http-purchase-registered` | `ramping-vus` | start 0; `30s:3,2m:3,30s:0` | Same shape, fewer VUs while `USERS` bounds the demo accounts |
| `http-cart` | `constant-arrival-rate` | 2/1s for 2m; pre 4, max 10 | Steady cart creation; 240 carts |
| `http-auth-login` | `constant-arrival-rate` | 2/1s for 1m; pre 4, max 10 | Steady logins; 120 tokens |
| `http-orders` | `constant-arrival-rate` | 1/1s for 2m; pre 2, max 6 | Fixed checkout rate; reads at most 120 carts |
| `http-orders-status` | `per-vu-iterations` | 2 VUs, 10 iterations each; max 5m | Today's `custom/status-regression.json` |
| `http-me-hot-status` | `constant-vus` | 5 VUs for 1m | Polling-style read load |
| `browser-cart` | `shared-iterations` | 2 VUs sharing 10 iterations; max 5m | Under the 4-VU browser cap |
| `browser-purchase` | `constant-vus` | 2 VUs for 1m | Under the 4-VU browser cap |

These values size within today's producer budgets. With the formulas in
"Sizing", `http-orders`' baseline needs 120 carts, 138 with its 15% margin.
`http-cart` then runs 1 VU for an estimated 152 s, and `browser-cart` runs
2 VUs for an estimated 187 s, both under `maxSeconds: 270`.
`http-me-hot-status` needs 273 tokens, 314 with margin, so `http-auth-login`
runs 2 VUs for an estimated 189 s.

## Load parameters

### Environment contract

Punch sets these variables on the k6 container. Each executor accepts only
its own variables; Punch rejects any other before Docker starts.

| Variable | k6 key | Executors | Value |
| --- | --- | --- | --- |
| `PUNCH_LOAD` | (none) | all | `parameters` or `config` |
| `PUNCH_LOAD_EXECUTOR` | `executor` | all | one of the six executor names |
| `PUNCH_LOAD_VUS` | `vus` | `shared-iterations`, `per-vu-iterations`, `constant-vus` | integer, at least 1 |
| `PUNCH_LOAD_ITERATIONS` | `iterations` | `shared-iterations`, `per-vu-iterations` | integer, at least 1 |
| `PUNCH_LOAD_MAX_DURATION` | `maxDuration` | `shared-iterations`, `per-vu-iterations` | k6 duration |
| `PUNCH_LOAD_DURATION` | `duration` | `constant-vus`, `constant-arrival-rate` | k6 duration, required |
| `PUNCH_LOAD_START_VUS` | `startVUs` | `ramping-vus` | integer, at least 0 |
| `PUNCH_LOAD_STAGES` | `stages` | `ramping-vus`, `ramping-arrival-rate` | `<duration>:<target>` pairs joined by commas, required |
| `PUNCH_LOAD_RATE` | `rate` | `constant-arrival-rate` | integer, at least 1, required |
| `PUNCH_LOAD_START_RATE` | `startRate` | `ramping-arrival-rate` | integer, at least 0 |
| `PUNCH_LOAD_TIME_UNIT` | `timeUnit` | both arrival-rate executors | k6 duration |
| `PUNCH_LOAD_PRE_ALLOCATED_VUS` | `preAllocatedVUs` | both arrival-rate executors | integer, at least 1, required |
| `PUNCH_LOAD_MAX_VUS` | `maxVUs` | both arrival-rate executors | integer, at least `preAllocatedVUs` |

Keys and defaults follow k6's executor reference
(`k6 x docs using-k6/scenarios/executors/<executor>`, read on 2026-11-13):
an unset optional variable leaves k6's default in place. `PUNCH_LOAD=config`
marks a run whose load is the `--config` JSON. An unset `PUNCH_LOAD` means
`default`.

The names avoid the `K6_` prefix. k6 reads `K6_VUS`, `K6_ITERATIONS`, and
similar variables itself, and environment variables outrank script options
(`k6 x docs using-k6/k6-options/how-to`), so a `K6_` name would replace the
script's scenario.

### Shared k6 function

Punch adds `vendor/punch/src/tests/support/load.ts` with one entry point,
beside `report.ts`. Both k6 Dockerfiles already copy that directory into the
build stage (`infra/docker/k6.Dockerfile`, line 20), so the image build needs
no change. A scenario spreads the function's result into `options`:

```ts
import { loadOptions } from "../../support/load";

export const options = {
  ...loadOptions({ browser: true }),
  thresholds: purchaseFlowThresholds,
  tags: { suite: "mini-commerce-browser-cart" },
};
```

`loadOptions` has three outcomes, decided by `PUNCH_LOAD`:

| `PUNCH_LOAD` | Returns | Effect |
| --- | --- | --- |
| `parameters` | `{ scenarios: { default: <scenario from PUNCH_LOAD_*> } }` | The parameters decide the load and outrank any `--config`. |
| `config` | `{}` | The script sets no load; the `--config` JSON applies. |
| unset | `{ scenarios: { default: <k6 default> } }` | k6's default single iteration. |

With `{ browser: true }`, the function adds `options.browser.type: "chromium"`
to the scenario it builds. The function validates every value with the rules
in the environment table and throws during init on a bad one, so k6 stops
before the first iteration. Punch validates the same values first, so a
throw means Punch and the function disagree.

k6 precedence makes the spread form necessary. Script options outrank a
`--config` file (`k6 x docs using-k6/k6-options/how-to`). A probe on local
k6 v2.3.0 on 2026-11-13 confirmed the three outcomes: spreading `{}` let a
`--config` JSON run its 3 shared iterations, a parameters scenario replaced
that JSON's scenario, and an unset `PUNCH_LOAD` ran
`1 iterations for each of 1 VUs`. The repository's k6 images are
`grafana/k6:0.54.0` and `0.54.0-with-browser`
(`infra/docker/k6.Dockerfile:24`, `infra/docker/k6-browser.Dockerfile:23`);
the first implementation task repeats the probe on both images.

The repository re-exports the function from
`tests/performance/k6/support/load.ts`, the same short-path pattern
`support/report.ts` uses. Every repository scenario calls `loadOptions`, and
the two browser scenarios pass `{ browser: true }`.

### Python load model

Punch adds `vendor/punch/src/punch/load.py`, standard library only. It owns
the parameter rules once, and every other component uses it:

- parsing flags, menu answers, and `PUNCH_LOAD_*` values into one immutable
  load value;
- reading a single-scenario k6 options JSON, or its top-level shortcuts, into
  the same value, so sizing treats parameters and JSON alike;
- writing the value as `PUNCH_LOAD_*` variables for `build_compose_run_command`;
- building the scenario object the TypeScript function builds, for evidence,
  the peak-VU check, and the parity test;
- the peak VUs of a load, which replaces `peak_vus` in
  `scripts/pg/perf_workflow.py`;
- a one-line summary such as
  `constant-arrival-rate: 20 iterations/1s for 2m (pre 10, max 50 VUs)`.

A parity test runs the TypeScript function under Node with a fixed table of
parameter sets and compares its scenarios with the Python model's output for
the same sets. It runs in Punch's test suite and fails on any key or value
difference.

## Menu

### Run job

After the data and target steps, the menu asks for the load. The cursor
starts on `Default`, so Enter gives the same run as the bare command:

```text
Load for http-orders:
> Default (1 iteration)
  Quick check (5 iterations)
  Baseline (constant-arrival-rate: 1 iteration/1s for 2m)
  Preset file...
  Build step by step...
```

`Baseline` is absent for a job without `spec.k6.baseline`. `Preset file...`
lists the files directly beneath the options directory, as `_choose_options`
does today, followed by the files beneath its `custom/` subdirectory.

`Build step by step...` first asks for the executor, in plain words:

```text
Executor:
> Fixed iterations, shared by all VUs      (shared-iterations)
  Fixed iterations per VU                  (per-vu-iterations)
  Constant VUs for a duration              (constant-vus)
  Ramping VUs through stages               (ramping-vus)
  Constant arrival rate                    (constant-arrival-rate)
  Ramping arrival rate through stages      (ramping-arrival-rate)
```

It then asks only the chosen executor's values, in the order of the
environment table. When the baseline uses the same executor, each prompt's
default is the baseline's value; otherwise it is k6's default, or empty for a
required value. A stages prompt asks for `<duration>:<target>` pairs one at a
time until the operator enters an empty line. The menu re-asks a value that
fails validation, quoting the rule.

Before the Docker confirmation, the menu prints the load summary. After a
step-by-step run, it offers to save the load as
`tests/performance/k6/options/custom/<name>.json`, so the same load can run
later with `--config custom/<name>.json`. The saved file holds the scenario
from the run's `punchLoad` record (see "Evidence"), so a browser job's file
carries the browser option the shared function added.

For a producer with sized targets, the existing `Size for a target job`
choice stays. Its target-load step offers the same five entries, and the
parameters describe the target's load.

### Run workflow

The last step's load uses the Run job picker. The data sizing question stays.
With sizing on, every earlier step is sized for the step that reads its data,
as today. With sizing off, every step runs the chosen load, and `baseline`
resolves to each step's own baseline.

Before Docker starts, the planner warns when a producer's load writes fewer
rows than its reader's load reads, counting both with the sizing formulas
when both can be counted. `browser-cart`'s baseline writes 10 carts while
`http-orders`' baseline reads up to 120, so that pair warns with sizing off.
It warns instead of failing because the duration and arrival-rate counts are
estimates. `./dev perf:workflow` prints the same warning for an earlier step
given an explicit load.

## Command line

### Flags

`punch run`, `./dev perf:<job>`, and `./dev perf:workflow` share one
argument group, defined once in `punch.load`. `scripts/pg/k6runner.py` adds
that group to its parser instead of declaring its own `--config`.

```text
./dev perf:http-orders                                    # default
./dev perf:http-orders --quick
./dev perf:http-orders --baseline
./dev perf:http-orders --config 5-vu-5m                   # preset, unchanged
./dev perf:http-orders --config custom/status-regression.json
./dev perf:http-orders --executor constant-arrival-rate \
  --rate 20 --duration 2m --pre-allocated-vus 10 --max-vus 50
./dev perf:http-cart --executor ramping-vus --stages 30s:5,1m:5,30s:0
```

Each `PUNCH_LOAD_*` variable has a flag with the same name in kebab case:
`--executor`, `--vus`, `--iterations`, `--max-duration`, `--duration`,
`--start-vus`, `--stages`, `--rate`, `--start-rate`, `--time-unit`,
`--pre-allocated-vus`, `--max-vus`.

`--quick`, `--baseline`, `--config`, and `--executor` are mutually
exclusive. A value flag without `--executor`, or one the executor does not
use, fails before Docker starts and names the executor's accepted flags.

`--config` accepts a preset stem, a path beneath the options directory such
as `custom/status-regression.json`, or a file path. Today
`scripts/pg/k6runner.py` (`resolve_config`) tries only the stem and a path
relative to the working directory, and `./dev` runs from `scripts/`, so
`custom/...` values do not resolve yet.

With `--size-for <target>`, the load flags describe the target's load, as
`--config` does today. `--baseline` then means the target's baseline, and no
load flag means the target's `default`, the same rule as everywhere else.

### Workflow steps

`./dev perf:workflow` keeps its `<job>[:<load>]` step syntax. A load is
`auto`, a named load, or a preset stem:

```text
./dev perf:workflow http-cart http-orders:baseline
./dev perf:workflow http-cart http-orders:quick
./dev perf:workflow http-cart http-orders --executor constant-vus --vus 5 --duration 2m
```

Load flags apply to the last step and conflict with a `:<load>` suffix on
that step. Earlier steps keep their `auto` sizing.

### Spec document

`scripts/pg/perf_spec.py` moves to version 3 with these step loads:

```json
{"mode": "auto"}
{"mode": "default"}
{"mode": "quick"}
{"mode": "baseline"}
{"mode": "preset", "value": "5-vu-5m"}
{"mode": "custom", "path": "custom/status-regression.json"}
{"mode": "parameters", "parameters": {"executor": "constant-vus", "vus": 5, "duration": "2m"}}
```

A version 2 document fails with a message naming version 3. The `auto`
fallback for a step that nothing sizes changes from the job's
`spec.k6.config` to `default`.

## Sizing

### Producer runs

`size_producer` returns the producer's sized load as load parameters:
`shared-iterations` with the sized VUs and iterations, and
`maxDuration` equal to the producer's `spec.sizing.maxSeconds` plus 30
seconds. The 30-second gap is the one every sized job YAML states today
(`maxSeconds: 270  # 30 s under the default config's 5m maxDuration`), so
each of today's sized producers keeps its `5m` limit. `write_producer_config`,
`SizingPlan.config`, and the generated `reports/state/k6-config-<job>.json`
files go away, along with `KEPT_SCENARIO_KEYS` and `SHORTCUT_KEYS`. The
shared function adds the browser option for a sized browser producer.

### Target loads

Sizing reads a target's load through the Python load model, whatever its
source. Rows needed, one row per iteration:

| Executor | Rows needed |
| --- | --- |
| `shared-iterations` | `iterations` |
| `per-vu-iterations` | `vus × iterations` |
| `constant-vus` | `⌈vus × duration ÷ iterationSeconds⌉` |
| `ramping-vus` | `⌈VU-seconds ÷ iterationSeconds⌉` |
| `constant-arrival-rate` | `⌈rate × duration ÷ timeUnit⌉` |
| `ramping-arrival-rate` | `⌈(area under the rate curve) ÷ timeUnit⌉` |

The ramping rows integrate a piecewise-linear curve: VUs from `startVUs`, or
the rate from `startRate`, move linearly to each stage's target over its
duration (`k6 x docs using-k6/scenarios/executors/ramping-arrival-rate`).
The arrival-rate rows are upper bounds: k6 drops iterations it cannot start
for lack of VUs, so the target reads at most that many rows. They need no
`iterationSeconds`. The margin and the VU calculation stay as they are. A JSON
with more than one scenario still fails sizing.

## GitHub

Both forms have one `load` choice with two values, `quick` and `baseline`,
the names the command line uses. Both default to `quick`.

| Form | `quick` | `baseline` |
| --- | --- | --- |
| `perf-job.yml` | The job runs 5 iterations | The job runs its baseline |
| `perf-workflow.yml` | Every step runs 5 iterations, with no data sizing | Every earlier step is sized for the step that reads its data, and the last step runs its baseline |

`perf-job` lists only jobs that read no earlier step's data, as today, so
neither load needs sizing there. A `quick` workflow needs none either: each
producer writes one row per iteration, so every reader finds the 5 rows it
reads. On a workflow, a baseline always comes with sizing, so GitHub cannot
dispatch the sizing-off baseline run that fails for
`browser-cart -> http-orders`.

The `workload` input, the data sizing checkbox, the `PRESET_LABELS` table,
and the `Custom:` entries leave the forms. `scripts/pg/perf_forms.py` stops
generating the workload block, so adding a custom config no longer needs
`./dev perf:forms --write`; `--check` keeps guarding that the job and
workflow lists match the catalog. `scripts/pg/perf_dispatch.py` maps `quick`
to a `quick` load on every step, and `baseline` to `auto` on the earlier
steps and `baseline` on the last.

`_perf-execute.yml` replaces its `workload` and `sizing` inputs with `load`,
and `request.json` records `kind`, `selection`, and `load`. The run names
show the load instead of the workload: `perf-job: <job> (<load>)` and
`perf-workflow: <workflow> (<load>)`.

## Kubernetes runtime

`./dev perf:<job> --runtime k8s` accepts `--config <preset>`, `--baseline`,
`--quick`, or no load. `--executor` and the value flags fail with a message
that they are compose-only.

The `punch-k6-options` ConfigMap holds one flat key per preset file
(`infra/k8s/perf/punch/kustomization.yaml`, `configMapGenerator`), and
`k6-run.sh` mounts the key named by the `config` parameter as
`/punch/options/<config>.json`. The generator therefore also lists each
baseline under the key `baseline-<job>.json`, and `--baseline` passes
`config=baseline-<job>`. `k6-run.sh` sets `PUNCH_LOAD=config` whenever it
adds `--config`. `--quick` passes `config=5-iterations`, or
`5-iterations-browser` for the two browser templates: those ConfigMap entries
already hold the `quick` shape, and a Punch test pins that the
`5-iterations.json` scenario equals the `quick` parameters' scenario. The
runtime passes no `PUNCH_LOAD_*` values. `k6-run.sh` rejects any `extra-env`
name that the template does not forward, and every template's `forward`
mirrors its job YAML, so `extra-env` cannot carry them.

Each per-job template in `infra/k8s/perf/punch/jobs/` defaults `config` to
`5-iterations` today. That default becomes empty, so a template run without
a load applies `default`, as a bare `./dev perf:<job>` does.

## Evidence

Punch's `buildSummaryJson` (`vendor/punch/src/tests/support/report.ts`)
adds a `punchLoad` record to every summary JSON: the source (`parameters`,
`config`, or `default`) and, for `parameters` and `default`, the scenario the
shared function built. The record comes from a module-level value that
`loadOptions` sets when the script calls it. `handleSummary` runs the init
code, so the value is present (measured on local k6 v2.3.0 on 2026-11-13).
A script that never calls `loadOptions` reports `punchLoad: null`.

Every `parameters` run is checked: step-by-step loads, flags, `quick`, and
sized producers. Punch rejects one before Docker starts when the job declares
no `outputs.summary`, because nothing could confirm the load. That rule
covers the four bundled fixtures in `vendor/punch/jobs/k6/`, none of which
declares a summary. Before the run, Punch deletes the job's previous summary
file, so a leftover from an earlier run cannot pass the check.

After a run that k6 finishes, Punch compares the record with its own request.
It compares the executor and its values and ignores the scenario's
`options` key, because Punch does not know which jobs run Chromium. The run
fails with "the script did not apply the load parameters" when the summary
is missing, reports another load, or reports `null`. This catches a
repository scenario whose `loadOptions` call is missing. `default` and
`config` runs are not checked. The run record in
`reports/state/punch-run.json` and the workflow evidence gain a `load` field
holding the load summary and its source; `config` stays as it is for JSON
runs.

## Compatibility

| Surface | After this change |
| --- | --- |
| `spec.k6.config` in a job YAML | Load error naming `spec.k6.baseline` |
| `options/*.json` presets, including `-browser` twins | Run unchanged with `--config <stem>` |
| `options/custom/*.json` | Run unchanged with `--config custom/<file>` |
| Bare `./dev perf:<job>` | `default` (1 iteration) instead of 5 iterations |
| `spec.json` version 2 | Rejected; version 3 required |
| GitHub `workload` input and data sizing checkbox | Replaced by `load`: `quick` or `baseline` |
| `reports/state/k6-config-<job>.json` | No longer written |
| Bundled Punch fixtures | Unchanged; `--quick` and `--executor` fail before Docker because they declare no summary |

The `-browser` presets stay for compatibility with `--config`. The
`./dev perf:workflow` planner still maps a preset stem to its `-browser` twin
for a browser step; named loads and parameters need no twin.

## Code and documentation changes

Punch changes land first and are pushed before Expresso bumps
`vendor/punch`, because CI checks out the pinned commit.

| Repository | Area | Change |
| --- | --- | --- |
| Punch | `src/tests/support/load.ts` | New shared function `loadOptions` and the applied-load record |
| Punch | `src/tests/support/report.ts` | `punchLoad` in `buildSummaryJson` |
| Punch | `src/punch/load.py` | New load model, flag group, environment writer |
| Punch | `src/punch/job.py` | `spec.k6.baseline` replaces `spec.k6.config`; reserved preset names |
| Punch | `src/punch/execution.py` | Set `PUNCH_LOAD*` variables; compare `punchLoad` after the run |
| Punch | `src/punch/sizing.py` | Load model in, load parameters out; three new executors |
| Punch | `src/punch/menu.py` | Load picker, step-by-step builder, save to `custom/` |
| Punch | `src/punch/workflow.py`, `__main__.py` | Load values instead of config paths; row-shortfall warning; shared flags on `punch run` |
| Punch | `k8s/k6-run.sh` | `PUNCH_LOAD=config` when it passes `--config` |
| Punch | `docs/decisions/0008-load-parameters.md` | New ADR recording that load parameters return beside `--config` |
| Punch | `docs/specs/spec-native-k6-config.md` | Banner pointing to ADR 0008; the dated decision stays as written |
| Punch | `tests/` | Load model, parity with `load.ts`, sizing formulas, menu flow, evidence check |
| Expresso | `tests/performance/k6/jobs/*.yaml` | `spec.k6.baseline` on all nine jobs |
| Expresso | `tests/performance/k6/options/baseline/` | Nine baseline JSON files |
| Expresso | `tests/performance/k6/scenarios/**` | Spread `loadOptions(...)` into `options` |
| Expresso | `tests/performance/k6/support/load.ts` | Re-export of the Punch function |
| Expresso | `scripts/pg/k6runner.py`, `perf_workflow.py`, `perf_spec.py` | Shared flags, named loads, spec version 3, parameter sizing, row-shortfall warning |
| Expresso | `scripts/pg/k8s_perf.py` | `--baseline`, `--quick`; reject parameter flags; baseline files in the ConfigMap |
| Expresso | `scripts/pg/perf_forms.py`, `perf_dispatch.py`, `.github/workflows/perf-*.yml`, `_perf-execute.yml` | One `load` input (`quick`, `baseline`) replacing `workload` and `sizing` |
| Expresso | `scripts/pg/tests/` | Updated guards in `test_k6_jobs.py`; new flag, spec, and form tests |
| Expresso | `docs/performance/orchestrator.md`, `tests/performance/k6/README.md`, `docs/cli-reference.md`, `docs/performance/k8s-runtime.md` | Named loads, flags, baselines, forms |
| Expresso | `docs/next-steps/load-profiles.md`, `docs/next-steps/README.md` | Thread file and index entry |

`scripts/pg/tests/test_k6_jobs.py` keeps its two source guards: scenarios
still contain no `scenarios:`, `vus:`, `iterations:`, `duration:`, or
`stages:` literal and read no `__ENV.VUS`, `ITERATIONS`, or `DURATION`. It
adds a guard that each scenario spreads `loadOptions(`, and its expected
config table becomes the expected baseline table.

## Alternatives rejected

### Generate a JSON from the menu answers

The menu could write each step-by-step answer to a temporary JSON and keep
`--config` as the only path into k6. This is what sizing does today, and it
is the editing step this design removes. It also keeps the browser twin
problem: every generated file must carry the browser option, which the
generator must know about per job.

### k6 shortcut flags or `K6_*` variables

Punch could pass `--vus`, `--iterations`, `--duration`, and `--stages` to
`k6 run`, or the matching `K6_*` variables. Neither expresses the
arrival-rate executors. k6's reference warns that shortcut flags "can replace
the script's scenarios with a `default` scenario" and drop browser options
(`k6 x docs using-k6/k6-options/reference`, section `VUs`).

### One JSON-encoded variable

A single `PUNCH_LOAD='{"executor":"constant-vus",...}'` carries everything
in one name. Flat variables map one-to-one to the flags and the menu
questions, read clearly in the printed compose command, and need no JSON
parsing in the k6 init code.

### Per-script `__ENV` reads

Before 2026-10-09 each scenario read `VUS`, `ITERATIONS`, and `DURATION`
itself (`vendor/punch/docs/specs/spec-target-data-sizing.md`), and the
scenarios drifted apart. One shared function, a Python mirror with a parity
test, and the evidence check keep a single implementation.

## Verification

Implementation is complete when all of these checks pass:

1. The precedence probe passes on `grafana/k6:0.54.0` and
   `0.54.0-with-browser`: `{}` keeps a `--config` JSON, a parameters scenario
   replaces it, and no input runs one iteration.
2. Punch's parity test passes for every executor with required-only and
   all-values parameter sets.
3. `./dev perf:http-cart` runs 1 iteration; `--quick` runs 5; `--baseline`
   runs the baseline; `--config 5-iterations` runs 5 from the preset.
4. `./dev perf:browser-cart --quick` starts Chromium without a `-browser`
   preset.
5. `./dev perf:http-orders --executor constant-arrival-rate --rate 1
   --duration 30s --pre-allocated-vus 2` runs, and its summary's `punchLoad`
   matches the request.
6. A stray flag, a missing required flag, and `--quick --baseline` each fail
   before Docker starts.
7. A bundled fixture run with `--quick` fails before Docker, and a repository
   scenario with its `loadOptions` call removed fails the evidence check after
   its run.
8. `./dev perf:workflow http-cart http-orders:baseline --plan` sizes
   `http-cart` for 120 rows plus margin, without writing a JSON, and
   `./dev perf:workflow browser-cart:baseline http-orders:baseline --plan`
   warns that 10 carts are fewer than the 120 rows `http-orders` reads.
9. The same plan succeeds for `ramping-vus` and `ramping-arrival-rate`
   targets given as flags.
10. The menu's step-by-step builder reaches Docker for each executor and
    saves a custom config that `--config custom/<name>.json` then runs.
11. On GitHub, `perf-job` runs a job at `quick` and at `baseline`, and
    `perf-workflow` runs a two-step workflow at `quick` (5 iterations each,
    no sizing) and at `baseline` (the earlier step sized), with
    `request.json` holding `kind`, `selection`, and `load`.
12. `./dev perf:http-purchase --runtime k8s --baseline` and `--quick` pass on
    minikube.
13. `pnpm pg:test`, Punch's unittest suite, `ruff`, the k6 package
    typecheck and build, and `./dev perf:forms --check` pass.

## Known costs

Two implementations build the scenario: the TypeScript function k6 runs and
the Python model that sizing, evidence, and the peak-VU check read. The
parity test and the evidence check keep them aligned, at the price of a Node
step in Punch's test suite.

Scripts take load from the environment again, which reverses the
2026-10-09 "config file only" decision in
`vendor/punch/docs/specs/spec-native-k6-config.md`. ADR 0008 records the
reversal and its reason; the dated spec keeps its text under a banner.

The bare command changes meaning. `./dev perf:<job>` now runs one iteration
instead of five, and anyone relying on five types `--quick`.

GitHub keeps two loads, `quick` and `baseline`, and loses the four preset
workloads and the custom entries. It also loses sizing-off runs at any load
other than `quick`. Operators who need a preset, a custom config, or a
per-step load on a runner use `./dev perf:workflow --spec` locally; a remote
entry point for them needs its own design.

Arrival-rate sizing over-produces whenever the target drops iterations,
because the estimate is an upper bound.

The baseline values are estimates until the builder's first runs confirm
them.

## Left to the builder

- Function, module, and flag-group names inside the stated files, and the
  menu's exact wording.
- Error message text, as long as each names the offending flag or key and the
  accepted alternatives.
- Whether the parity test runs `load.ts` through esbuild or a TypeScript
  loader under Node.
- The split of each repository's change into commits.
