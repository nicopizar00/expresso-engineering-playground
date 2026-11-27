# Running Punch jobs and workflows on Expresso

Status: open. Punch workflows run locally and on demand from GitHub Actions. The
GitHub Actions design below is implemented and verified on GitHub on
2026-10-18 (Expresso `4329fc9`, Punch `3e7141f`) and, with the renamed
`perf-job` and `perf-workflow` forms, on 2026-10-19 (Expresso `634ff6e`, Punch
`ac7d88e`), and, with the `workload` input and the workflow form's data
sizing switch, on 2026-10-19 (Expresso `aaa58e5`, Punch `9a4b79b`). Local
setup and the start page still need decisions.

> NOTE: the sections below that describe the `workload` input, the data
> sizing checkbox, and spec version 2 describe forms that were replaced by one
> `load` input (`quick` or `baseline`) and spec version 3; see
> [`performance/orchestrator.md`](../performance/orchestrator.md#github-actions-perf-job-and-perf-workflow).

Goal: a person who has never run a Punch job on Expresso picks the right
entry point, runs one job or a workflow, and reads the result, from one
page, without reading code.

## What is built

| Entry point                                                            | Runs                                                                                                                                                                                                                  | Stack                                                      | Result                                                                         |
| ---------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------- | ------------------------------------------------------------------------------ |
| `./dev perf:<job>`                                                     | One job; `--config`, `--produce`, `--data`                                                                                                                                                                            | Local Docker (`./dev up`, `./dev up web` for browser jobs) | Console metrics; `tests/performance/k6/reports/`                               |
| `./dev perf:workflow <job>[:<shape>] ...`                              | Jobs in order; each step reads what earlier steps wrote; `auto` sizes writers; `--plan` validates only                                                                                                                | Local Docker                                               | `tests/performance/k6/reports/workflow/`                                       |
| GitHub Actions, `perf-job` and `perf-workflow` forms                   | One standalone job, or one of nine catalog workflows, at one workload for the last step (a preset or a committed custom config); earlier steps are sized automatically, or run the same workload with data sizing off | The GitHub runner (app and k6 on one 4-vCPU VM)            | Job summary with each threshold's result; artifact `perf-<run id>-<attempt>`   |
| CI `perf-smoke` job                                                    | `http-purchase` once, then `http-cart`, `http-orders`, `http-orders-status` as a workflow                                                                                                                             | The GitHub runner                                          | Job pass or fail                                                               |
| Punch's menu and CLI (`python3 -m punch menu`, `punch run --size-for`) | One job, interactively or sized for a target                                                                                                                                                                          | Local Docker                                               | `tests/performance/k6/reports/`; run evidence in `vendor/punch/reports/state/` |
| `./dev perf:<job> --runtime k8s`                                       | One job on Argo Workflows                                                                                                                                                                                             | minikube                                                   | S3; see [punch-k8s.md](punch-k8s.md)                                           |

Workflow rules and evidence: [`orchestrator.md`](../performance/orchestrator.md#workflows-perfworkflow).

Measured on GitHub on 2026-10-16:

| Chain                                                                        | Job time   | Stack start           | Chain      |
| ---------------------------------------------------------------------------- | ---------- | --------------------- | ---------- |
| `browser-purchase` → `http-orders-status:5-vu-5m` (rejected: 81 browser VUs) | 15 s       | not started           | not run    |
| `browser-cart` → `http-orders:1-iteration`                                   | 3 min 2 s  | 2 min 16 s (with web) | 8 s        |
| `http-cart` → `http-orders:5-vu-5m`                                          | 11 min 9 s | 1 min 52 s            | 8 min 48 s |

Measured on GitHub on 2026-10-17 with the `perf-run` and `perf-chain` forms
(`a8f7460`), all thresholds held:

| Form run                                                                                                                                           | Job time   | Stack start           | Run                                                      |
| -------------------------------------------------------------------------------------------------------------------------------------------------- | ---------- | --------------------- | -------------------------------------------------------- |
| `perf-run`: `http-purchase`, `1 journey`                                                                                                           | 2 min 27 s | 1 min 52 s            | 1 s                                                      |
| `perf-chain`: `http-cart` → `http-orders`, step 2 `5 users for 5 minutes`                                                                          | 11 min 1 s | 1 min 47 s            | 8 min 48 s                                               |
| `perf-chain`: `http-cart` → `http-orders` → `http-orders-status`, step 3 `custom/status-regression.json` (producers sized to 27 and 23 iterations) | 3 min 18 s | 1 min 52 s            | 57 s                                                     |
| `perf-chain`: `browser-cart` → `http-orders` → `http-orders-status`                                                                                | 3 min 24 s | 2 min 24 s (with web) | 31 s                                                     |
| `perf-chain`: `http-purchase-registered` → `http-auth-login` → `http-me-hot-status`                                                                | 2 min 44 s | 1 min 54 s            | 20 s                                                     |
| `perf-chain`: `http-orders -> http-cart` through the API                                                                                           | none       | not started           | rejected by GitHub (HTTP 422: not in the allowed values) |

Measured on GitHub on 2026-10-18 with the two-input forms (`4329fc9`); every
threshold held in the runs that started the stack:

| Form run                                                                                                                                                   | Job time   | Stack start | Run                                                              |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------- | ----------- | ---------------------------------------------------------------- |
| `perf-run`: `http-purchase`, `1 journey`                                                                                                                   | 2 min 20 s | 1 min 50 s  | 2 s                                                              |
| `perf-chain`: `http-cart` → `http-orders` → `http-orders-status`, target `Custom: custom/status-regression.json` (producers sized to 27 and 23 iterations) | 3 min 16 s | 1 min 54 s  | 57 s                                                             |
| `perf-chain`: `browser-purchase` → `http-orders-status`, target `5 users for 5 minutes`                                                                    | 12 s       | not started | rejected before the stack: 81 browser VUs, cap 4                 |
| `perf-chain`: `http-cart -> http-orders`, target `Auto (data-size producer; default otherwise)` through the API                                            | none       | not started | rejected by GitHub (HTTP 422: not in the list of allowed values) |

Measured on GitHub on 2026-10-19 with the renamed forms (`634ff6e`, Punch
`ac7d88e`); every threshold held:

| Form run                                                                                                                                                      | Job time   | Stack start | Run  |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------- | ----------- | ---- |
| `perf-job`: `http-purchase`, `1 journey`                                                                                                                      | 2 min 11 s | 1 min 45 s  | 1 s  |
| `perf-workflow`: `http-cart` → `http-orders` → `http-orders-status`, target `Custom: custom/status-regression.json` (producers sized to 27 and 23 iterations) | 3 min 17 s | 1 min 51 s  | 57 s |

Their artifacts keep the file layout of the `4329fc9` runs, with
`workflow/workflow.json` in place of `chain/chain.json`.

## Friction found so far

- **Setup is four manual steps, and the docs disagree.** Submodule, Python
  dependency, `./dev up`, and the k6 image build. `orchestrator.md` installs
  the dependency in a venv; `README.md`, `CLAUDE.md`, and
  `tests/performance/k6/README.md` use a bare `pip install`, which Homebrew
  Python refuses with `externally-managed-environment`.
- **Local runs use the k6 image as last built.** The image bakes the
  compiled scenarios, so after a scenario change `./dev perf:*` runs the old
  code until someone rebuilds it by hand. The GitHub forms rebuild it every
  run.
- **Picking a local job needs the README.** Nine names; what each
  reads, writes, and targets lives in README tables, and the CLI lists no
  jobs. The GitHub forms offer only standalone jobs and valid
  workflows.
- **Local shapes are terse.** `auto`, `1-iteration`, `5-iterations`,
  `1-vu-5m`, `5-vu-5m` on the CLI. The GitHub forms use labels such as
  `1 journey`; plans and rejections name both, as in
  `1 journey (1-iteration)`.
- **Sizing has three entry points:** `perf:workflow` with `auto`, Punch's menu,
  and `punch run --size-for`. `./dev perf:<job>` has none.
- **Single runs read leftover data.** `./dev perf:http-orders` reads whatever
  `data/carts.csv` holds; a workflow never does.
- **HTML reports sit inside the artifact zip.** The job summary shows each
  threshold's result; the HTML report needs a download.
- **The browser VU cap (4) is unmeasured.**
- **About 1,400 lines across five docs** (k6 README 349, `orchestrator.md`
  385, `k8s-runtime.md` 439, `cli-reference.md` 134, `validation.md` 106),
  plus Punch's README. No page maps "I want to do X" to "run Y".

## GitHub Actions design

Use two user-facing manual GitHub workflows and one internal reusable GitHub
workflow. This
is the smallest design that keeps the simple case simple, prevents invalid
job order in the form, and shares all execution behavior.

| GitHub workflow     | Trigger             | Responsibility                                                                          |
| ------------------- | ------------------- | --------------------------------------------------------------------------------------- |
| `perf-job.yml`      | `workflow_dispatch` | Select and run one job that needs no earlier producer                                   |
| `perf-workflow.yml` | `workflow_dispatch` | Select one complete valid producer/consumer workflow, its workload, and data sizing     |
| `_perf-execute.yml` | `workflow_call`     | Normalize and validate form values, run them, summarize them, and upload their evidence |

The current user-facing `perf.yml` is replaced by the first two GitHub workflows.
The existing CI `perf-smoke` job remains an automatic gate and is not another
manual form. Reusing `_perf-execute.yml` from CI is a separate decision.

This design is only for Compose on a GitHub-hosted runner. Kubernetes, AWS,
schedules, arbitrary graph editing, and capacity testing are out of scope.

### Verified platform constraints

The following constraints were checked against the official documentation on
2026-10-16:

- A `workflow_dispatch` form declares a fixed list of inputs in YAML. A
  `choice` input selects one string; it cannot update another input's options.
  A form may have at most 25 top-level inputs. See
  [workflow dispatch inputs](https://docs.github.com/en/actions/reference/workflows-and-actions/workflow-syntax#onworkflow_dispatchinputs).
- The GitHub workflow file must exist on the default branch before it appears in the
  Actions UI. The operator can then select the Git ref to run from the Branch
  dropdown. See
  [manually running a workflow](https://docs.github.com/en/actions/how-tos/manage-workflow-runs/manually-run-a-workflow).
- A same-repository reusable GitHub workflow is called as a GitHub job, uses
  `workflow_call`,
  and resolves at the same commit as its caller when referenced with a relative
  path. See
  [reusing workflows](https://docs.github.com/en/actions/how-tos/reuse-automations/reuse-workflows).
- Dispatch values are untrusted input. They must be passed to a validator as
  data, not interpolated into a shell program. See
  [script injections](https://docs.github.com/en/actions/concepts/security/script-injections).
- `actions/upload-artifact@v4` produces an artifact URL and SHA-256 digest and
  treats an uploaded artifact as immutable. See the
  [upload-artifact action](https://github.com/actions/upload-artifact/tree/v4/).
- A public-repository `ubuntu-latest` runner currently has 4 vCPUs, 16 GB of
  RAM, and 14 GB of SSD space; private repositories receive a smaller standard
  runner. See
  [GitHub-hosted runner specifications](https://docs.github.com/en/actions/reference/runners/github-hosted-runners#standard-github-hosted-runners-for-public-repositories).
- k6 thresholds, not checks alone, determine a threshold failure and non-zero
  exit. `handleSummary()` can write JSON and HTML outputs. Sources:
  `k6 x docs using-k6/thresholds` and
  `k6 x docs results-output/end-of-test/custom-summary` (k6 docs v2.3.0).

These constraints rule out dependent job dropdowns in the native form.
The workflow form therefore selects an already valid complete workflow.

### What the forms look like

The job form contains two inputs:

```text
Run workflow: Punch performance — job
Use workflow from: [ main                         v ]

Job               [ http-purchase                 v ]
Workload          [ 1 journey                     v ]

                                             [ Run workflow ]
```

The workflow form contains three inputs: one workflow, the workload for its last
step, and the data sizing checkbox.

```text
Run workflow: Punch performance — workflow
Use workflow from: [ main                                           v ]

Workflow          [ http-cart -> http-orders -> http-orders-status v ]
Workload          [ 5 journeys                                     v ]
[x] Data sizing

                                                  [ Run workflow ]
```

Both forms use `run-name` so the Actions list shows the selected job or
workflow, the workload, and the initiating actor; the workflow form's run name adds
`no data sizing` when the checkbox is clear. Human-readable workloads are
translated to stable internal loads at the form boundary:

| Workload                | Internal load                                 |
| ----------------------- | --------------------------------------------- |
| `1 journey`             | `{"mode": "preset", "value": "1-iteration"}`  |
| `5 journeys`            | `{"mode": "preset", "value": "5-iterations"}` |
| `1 user for 5 minutes`  | `{"mode": "preset", "value": "1-vu-5m"}`      |
| `5 users for 5 minutes` | `{"mode": "preset", "value": "5-vu-5m"}`      |
| `Custom: <path>`        | `{"mode": "custom", "path": "<path>"}`        |

The workload always applies to the last job. With data sizing on, every
earlier step is automatic: when it produces data for a later step, the planner
sizes it for the first compatible reader, resolving from the end of the
workflow; otherwise it uses the job's default k6 config. A custom config on the
last step participates in sizing the earlier producers. With data sizing off,
every step runs the workload, and a reader that needs more rows than its
writer wrote reuses rows. A different load for an intermediate step needs
`./dev perf:workflow` or a committed version 2 spec.

Browser jobs transparently map supported presets to their `-browser`
variant. A duration preset with no browser variant is rejected during
planning. The static form cannot hide incompatible workloads after a job
or workflow is selected, so the planner is the authority. After resolving any
browser load, including a custom config or a size derived from the last
step's workload, the planner must be able to calculate its peak VUs and reject a value
above the current cap of 4.

Custom workloads are committed JSON objects beneath
`tests/performance/k6/options/custom/`. `./dev perf:forms` lists each one as
`Custom: <path>`, with `<path>` relative to `tests/performance/k6/options/`.
The normalizer accepts only a workload it lists for the checked-out commit, and
the path rules still reject absolute paths, `..`, non-JSON files, missing
files, and paths outside the options directory. The form takes no free-text
path or inline JSON, which keeps a run reproducible from its selected Git ref.

### Catalog-derived choices

The standalone list contains every catalog job whose `requires` list is
empty. An optional dataset does not block a standalone run. The six current
choices are:

- `browser-cart`
- `browser-purchase`
- `http-auth-login`
- `http-cart`
- `http-purchase`
- `http-purchase-registered`

A producer-to-consumer edge exists only when the producer declares the
dataset, names the consumer as a target, and the consumer declares that
dataset as required or optional. Workflow choices are every unique, acyclic path
of two to four jobs starting at a standalone job. Every workflow must
also pass the existing workflow planner. The nine current choices are:

1. `browser-cart` → `http-orders`
2. `browser-cart` → `http-orders` → `http-orders-status`
3. `http-cart` → `http-orders`
4. `http-cart` → `http-orders` → `http-orders-status`
5. `browser-purchase` → `http-orders-status`
6. `http-purchase` → `http-orders-status`
7. `http-auth-login` → `http-me-hot-status`
8. `http-purchase-registered` → `http-auth-login`
9. `http-purchase-registered` → `http-auth-login` → `http-me-hot-status`

One repository command, `./dev perf:forms --write|--check`, owns this
derivation. Write mode replaces only marked generated option blocks in
`perf-job.yml` and `perf-workflow.yml`; check mode fails if those blocks do not
match the catalog and the custom configs. Tests pin the current six and nine choices, reject
duplicates and cycles, enforce the four-step bound, and prove that every
emitted workflow passes `plan_workflow`.

The same command writes the workload list into both forms: the four presets,
then one `Custom: <path>` entry per committed JSON file beneath
`tests/performance/k6/options/custom/`.

The form is convenience, not a security boundary. The normalizer regenerates
the catalog choices at run time and rejects an input not in them. This also
protects CLI or API dispatches that bypass the dropdown.

### Normalized execution contract

Both forms call `_perf-execute.yml` with the inputs `kind`, `selection`, and
`workload`; the workflow form also passes `sizing`, which defaults to `true`.
A repository command reads those values from environment variables, resolves
the selection to one job or an ordered workflow, makes every step automatic
(or, with `sizing` false, gives every step the workload's load), and replaces
the last step's load with the workload. The result is one versioned JSON document; a single run is the
same document with one step. The workflow
`http-cart -> http-orders -> http-orders-status` with the workload
`Custom: custom/status-regression.json` and data sizing on produces:

```json
{
  "version": 1,
  "steps": [
    { "job": "http-cart", "load": { "mode": "auto" } },
    { "job": "http-orders", "load": { "mode": "auto" } },
    {
      "job": "http-orders-status",
      "load": { "mode": "custom", "path": "custom/status-regression.json" }
    }
  ]
}
```

The reusable GitHub workflow declares these as typed `workflow_call` strings. Its
first repository command, `./dev perf:dispatch`, writes the attempted inputs
to `request.json`, validates them, and writes valid normalized input to the
immutable `spec.json`. It separately initializes `dispatch.json` with run
metadata and the current stage. The command emits only bounded booleans and
identifiers, such as whether the browser stack is required, through
`GITHUB_OUTPUT`.

Planning and execution consume the same `spec.json` through a stable
`perf:workflow --spec <path>` interface. The current positional interface remains
valid for local use. No step constructs a shell command string, calls `eval`,
or expands `${{ inputs.* }}` inside shell source; form inputs reach Python
through environment variables or quoted arguments.

The planner resolves all jobs, dataset links, presets, custom files, and
producer sizing before Docker starts. It then records the fully resolved k6
config and data flow for every step. Execution stops on the first failed step
and marks later steps skipped.

### Reusable GitHub workflow contract

`_perf-execute.yml` has one `ubuntu-latest` job. Keeping planning, Compose,
k6, reports, and artifact upload in the same job preserves the local files and
avoids cross-job artifact merging. Its contract is:

- `permissions: contents: read` and `timeout-minutes: 60`.
- Checkout the selected ref with recursive submodules, then use Python 3.11
  with a pip cache based on `vendor/punch/requirements.txt`.
- Create the report directory and dispatch record, normalize the form input,
  and run the complete plan before starting the stack.
- Run `./dev up web` when any step is a browser job; otherwise run
  `./dev up`.
- Build `k6`, and also `k6-browser` when required, so the run never executes a
  stale scenario baked into an earlier image.
- Make the reports directory writable by the k6 container and execute the
  exact specification that was planned.
- On stack failure, capture Compose service state and the last 200 log lines.
  On execution failure, preserve the failed step and mark remaining steps
  skipped.
- With `if: always()`, finalize the dispatch record, upload the whole reports
  directory once using `actions/upload-artifact@v4`, append the summary and
  artifact link to `GITHUB_STEP_SUMMARY`, and tear the stack down.

The artifact name is `perf-<run-id>-<attempt>`. `if-no-files-found: error`
turns an evidence regression into a visible failure. The upload action's
`artifact-url` and `artifact-digest` are added to the job summary after the
immutable artifact exists; they cannot be written back into that artifact.
Failures before checkout can only be represented by the GitHub job log. After
report-directory initialization, every normal failure attempts an artifact
upload; cancellation, runner loss, or an artifact-service outage cannot offer
that guarantee.

### Result and evidence contract

The artifact contains:

- `request.json`: the three form values received by the reusable GitHub workflow;
- `spec.json`: the immutable normalized specification used by both planning
  and execution;
- `dispatch.json`: event ref and commit SHA, actor, execution stage, final
  status, artifact name, and runner label;
- `workflow.json` and `summary.md`: the resolved steps, dataset links, generated
  configs, warnings, errors, step status, and timings;
- each step's k6 JSON summary, HTML report, console log, and any generated
  producer config;
- Compose diagnostic output when stack startup fails.

No environment values or secrets are copied into evidence.

The custom k6 JSON summary records every threshold as metric, expression, and
`ok` value in addition to its aggregate `passed` value. The workflow summary uses
those results rather than inventing another pass rule. Checks only gate a run
when the scenario defines a threshold for the `checks` metric. Missing metrics
are shown as “not emitted,” not zero.

The job summary starts with `Passed`, `Failed`, or `Rejected`, then shows one
row per step with job, resolved load, data flow, duration, request count,
error rate, latency, checks, and threshold gate. A details section lists every
threshold expression and result, warnings, the selected ref and SHA, and a
direct artifact link plus digest.

Every summary includes this warning:

> The app and k6 share one GitHub-hosted runner. Use these results for
> regression evidence, not capacity claims. Compare only runs with the same
> workload, test data, and environment.

### Failure behavior

| Failure                                                           | Result                                                                                         |
| ----------------------------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| Unknown or stale workflow or workload                             | Reject before Docker; annotate the error and upload the received request                       |
| Missing required producer or invalid order                        | Reject before Docker; show the missing dataset and compatible producer                         |
| Workload a browser step cannot run                                | Reject before Docker; show the supported choices for that job                                  |
| Invalid or missing custom config                                  | Reject before Docker; show the path rule or JSON error                                         |
| Browser load, its own or sized for the target, exceeds the VU cap | Reject before Docker; identify the resolved config, peak VUs, and the step whose load to lower |
| Stack or image build fails                                        | Fail; attach Compose diagnostics and skip k6                                                   |
| k6 exits non-zero or a threshold fails                            | Fail that step, skip later steps, retain all completed and failed-step evidence                |
| Summary or artifact evidence is missing                           | Fail the job instead of reporting an unevidenced success                                       |
| Teardown fails after another failure                              | Preserve the original result and add a cleanup warning                                         |

### Alternatives rejected

- One overloaded form has fewer files but exposes irrelevant step fields for
  single runs and mixes two user intents.
- One GitHub workflow per Punch workflow would need 15 user-facing files today and would
  duplicate setup and evidence behavior.
- Independent job dropdowns cannot prevent invalid order in GitHub's
  static native form.
- A load and a custom-config path for each of four steps in the workflow form
  would show unused fields for shorter workflows and ask the operator to know
  the planner's steps. One workload for the last step keeps producer sizing;
  `./dev perf:workflow` and a version 2 spec keep per-step control. See the
  [form simplification design](../superpowers/specs/2026-10-17-performance-form-simplification-design.md).
- A custom GitHub App or external UI could provide dynamic dependent selects,
  but adds authentication, deployment, and maintenance that nine static
  workflows do not justify.

### Design acceptance conditions

The design is satisfied when:

1. The generated forms contain exactly six standalone jobs and nine
   valid workflows for the current catalog.
2. A one-step run, a two-step producer/consumer run, and each current
   three-step workflow can be dispatched without editing YAML.
3. The last step accepts a preset or committed custom workload; with data
   sizing on, every earlier step is sized automatically and a custom config on
   the last step sizes the earlier producers; with it off, every step runs the
   workload.
4. An invalid workflow or workload submitted through the API is rejected before
   Docker, even though it never appeared in the UI.
5. Planning and execution consume the same `spec.json`, and that exact file is
   uploaded as evidence.
6. Threshold failures fail the job and appear by expression in the summary.
7. Every normal failure after evidence initialization attempts one immutable
   artifact upload; when upload succeeds, its URL and digest appear in the job
   summary.
8. Runner results are labeled as regression evidence, not capacity results.

## Remaining questions

1. Does the start page live at the top of
   `tests/performance/k6/README.md`, or in a new page organized by task?
2. Does `./dev perf:doctor` check the submodule, Python environment, images,
   and stack, or does each performance command build missing images itself?
3. Which Python environment works for both Homebrew Python and CI? The local
   docs must use that environment consistently.
4. What browser VU count does the runner sustain? Measure it before changing
   the starting cap of 4.

## How to evaluate

Run a fresh-reader walkthrough. Give a person, or a new agent session, only
the docs and these tasks; record each doc opened, each command tried, the
time taken, and where they stopped:

1. Run `http-purchase` once locally and say whether it passed.
2. Run cart → order → status locally, with the orders sized for a 5-minute
   status run.
3. From `perf-job.yml`, run `http-purchase` once and report its threshold
   result.
4. From `perf-workflow.yml`, run `http-cart` → `http-orders` at 5 VUs for 5
   minutes and report step 2's p90.

The thread is done when each task works from one page, without reading code
or asking for help.
