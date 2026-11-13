# Load profiles implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Every Punch run applies exactly one load: a named load (`default`,
`quick`, `baseline`), load parameters that one shared k6 function turns into
the scenario, or a k6 options JSON. Menus, flags, sizing, Kubernetes, and the
GitHub forms all use that one model.

**Architecture:** `vendor/punch/src/punch/load.py` owns the load rules in
Python: parsing, the `PUNCH_LOAD_*` environment, the scenario mirror, peak
VUs, and the flag group. `vendor/punch/src/tests/support/load.ts` builds the
same scenario inside k6 and records it for the summary JSON. Sizing,
execution, workflows, the menu, `./dev perf:*`, Kubernetes, and the GitHub
dispatcher take a `Load` value instead of a config path. Punch lands first
(its own repository and branch), then Expresso, then the `vendor/punch`
pointer bump.

**Tech Stack:** Python 3.10+ standard library (Punch engine, `scripts/pg`),
PyYAML, simple-term-menu (Punch menu only), TypeScript bundled by esbuild for
k6 0.54, Node's built-in test runner for the TypeScript half of the parity
test, Docker Compose, Argo Workflows.

**Spec:** `docs/superpowers/specs/2026-11-13-load-profiles-design.md`

## Global constraints

- No AI attribution in commits, PR descriptions, or generated docs (repository `CLAUDE.md`).
- English for committed content. No credentials or secrets in committed content.
- Load the `technical-writing` skill before writing or revising any document; no em dashes, en dashes, or ` -- ` in documents; headings in sentence case.
- A `vendor/punch` pointer bump must reference a Punch commit already pushed to its remote, or CI checkout fails.
- Punch engine: standard library only outside YAML loading and the menu (`vendor/punch/CLAUDE.md` rule 2). `punch/load.py` is standard library only.
- Punch's host needs no Node (`vendor/punch/CLAUDE.md` rule 1): Punch's Python suite never starts Node. The TypeScript half of the parity test runs in Expresso's k6 package, where CI already runs `npm test`.
- Core `scripts/pg/` stays standard-library-only.
- Variable names use the `PUNCH_LOAD_` prefix, never `K6_`. The k6 executor parameter is called `executor` everywhere, never `mode`.
- `default` = `per-vu-iterations`, 1 VU, 1 iteration, `maxDuration: 10m`. `quick` = `shared-iterations`, 1 VU, 5 iterations, `maxDuration: 5m`.
- Repository k6 images: `grafana/k6:0.54.0` and `grafana/k6:0.54.0-with-browser`.
- Python formatting: ruff 0.7.4, line length 100, in both repositories.
- Punch commits go to branch `feat/load-profiles` in `vendor/punch`; Expresso commits go to branch `feat/load-profiles`. Never stage the `vendor/punch` gitlink before Task 20.
- Expected red: Expresso's `pnpm pg:test` fails from Task 6 until Task 16, because `scripts/pg` reads the live `vendor/punch` tree. Tasks 2 to 12 run only Punch's suite; Expresso tasks state which suites must pass.

Commands used throughout:

```bash
# Punch suite (from vendor/punch)
PYTHONPATH=src python3 -m unittest discover -s tests -p 'test_*.py'
ruff check src tests && ruff format --check src tests
# One Punch test module
PYTHONPATH=src python3 -m unittest tests.test_load -v
# Expresso orchestrator suite (from the repository root)
pnpm pg:test
ruff check scripts/pg && ruff format --check scripts/pg
# One Expresso test module (from scripts/)
python3 -m unittest pg.tests.test_k6runner -v
# Expresso k6 package (from tests/performance/k6)
npm run typecheck && npm test && npm run build
```

## Review focus

1. **A `PUNCH_LOAD_*` variable already set in the operator's shell.** A default or JSON run must not pass it to k6. Pinned in Task 7 (`test_host_punch_load_variables_never_reach_compose`).
2. **Stages typed with spaces**, such as `--stages "30s:5, 1m:0"`. They are accepted and normalized. Pinned in the shared case table (Task 2, case `ramping-vus, stages with spaces`).
3. **A parameters run that fails its thresholds** (k6 exits 99). It reports k6's exit code, not a load mismatch, and the load check is skipped. Pinned in Task 7 (`test_threshold_failure_reports_the_k6_exit_code`).
4. **A baseline JSON with extra scenario keys** such as `gracefulStop`, `tags`, or `options`. Sizing reads its load and ignores those keys. Pinned in Task 3 (`test_config_ignores_keys_that_are_not_load_values`).
5. **`--config quick`, `--config default`, `--config baseline`.** These are the named loads, never file lookups. Pinned in Task 5 (`test_config_names_a_named_load`).

---

## Phase A: Punch (`vendor/punch`)

Before Task 2: `cd vendor/punch && git switch -c feat/load-profiles`.

### Task 1: Precedence probe on the 0.54 images

The design rests on three k6 behaviours measured on k6 v2.3.0. This task
repeats them on the repository images before any code changes. If any
result differs, stop and bring the output to the user: the design does not
hold on 0.54.

**Files:**
- Create: `docs/next-steps/load-profiles.md` (Expresso)
- Modify: `docs/next-steps/README.md` (index entry)

- [ ] **Step 1: Write the probe in a fresh temporary directory**

```bash
probe=$(mktemp -d) && cd "$probe"
cat > probe.js <<'EOF'
const mode = __ENV.PROBE || "default";
const scenarios = {
  parameters: { default: { executor: "shared-iterations", vus: 1, iterations: 2 } },
  default: { default: { executor: "per-vu-iterations", vus: 1, iterations: 1, maxDuration: "10m" } },
};
export const options = mode === "config" ? {} : { scenarios: scenarios[mode] };
export default function () {}
export function handleSummary(data) {
  return { stdout: JSON.stringify({ record: mode, iterations: data.metrics.iterations.values.count }) + "\n" };
}
EOF
echo '{"scenarios":{"default":{"executor":"shared-iterations","vus":1,"iterations":3}}}' > cfg.json
```

- [ ] **Step 2: Run the three cases on both images**

```bash
for image in grafana/k6:0.54.0 grafana/k6:0.54.0-with-browser; do
  docker run --rm -v "$PWD:/p:ro" -e PROBE=config     "$image" run -q --config /p/cfg.json /p/probe.js
  docker run --rm -v "$PWD:/p:ro" -e PROBE=parameters "$image" run -q --config /p/cfg.json /p/probe.js
  docker run --rm -v "$PWD:/p:ro"                     "$image" run -q /p/probe.js
done
```

Expected, for each image, these three lines in order:
`{"record":"config","iterations":3}`, `{"record":"parameters","iterations":2}`,
`{"record":"default","iterations":1}`.

- [ ] **Step 3: Open the thread file with the evidence**

Load the `technical-writing` skill. Write `docs/next-steps/load-profiles.md` in the
shape of the other files in `docs/next-steps/`: the goal, a link to the spec,
and an "Evidence" section with the date, both image tags, and the six output
lines. Add one line for it to `docs/next-steps/README.md`.

- [ ] **Step 4: Commit (Expresso)**

```bash
git add docs/next-steps/load-profiles.md docs/next-steps/README.md
git commit -m "docs(next-steps): open load profiles with the k6 0.54 precedence probe"
```

### Task 2: Load parameters model

**Files:**
- Create: `vendor/punch/src/punch/load.py`
- Create: `vendor/punch/src/tests/support/load-cases.json`
- Create: `vendor/punch/tests/test_load.py`

**Interfaces:**
- Produces:
  - `EXECUTORS: tuple[str, ...]`: the six names in the spec's order.
  - `Value(key: str, env: str, kind: str, minimum: int = 0)`, frozen. `kind` is one of `"count"`, `"duration"`, `"stages"`. `env` is the variable name, such as `"PUNCH_LOAD_PRE_ALLOCATED_VUS"`. Property `flag` returns, for example, `"--pre-allocated-vus"`.
  - `VALUES: tuple[Value, ...]`, in environment-table order: `vus`, `iterations`, `maxDuration`, `duration`, `startVUs`, `stages`, `rate`, `startRate`, `timeUnit`, `preAllocatedVUs`, `maxVUs`.
  - `EXECUTOR_KEYS: dict[str, tuple[str, ...]]`: each executor's k6 keys, in `VALUES` order.
  - `REQUIRED_KEYS: dict[str, tuple[str, ...]]`.
  - `K6_DEFAULTS: dict[str, int | str]`.
  - `LoadError(ValueError)`.
  - `Stage = tuple[str, int]`.
  - `Parameters(executor: str, values: Mapping[str, Any])`, frozen. `values` holds only the keys that were given. Stages are a `tuple[Stage, ...]`.
  - `parse_duration(text: str) -> Fraction`, moved from `punch.sizing`.
  - `parse_value(key: str, text: str) -> int | str | tuple[Stage, ...]`.
  - `parse_parameters(executor: str, raw: Mapping[str, str]) -> Parameters`.
  - `parameters_from_environment(environ: Mapping[str, str]) -> Parameters | None`.
  - `environment_variables(parameters: Parameters) -> dict[str, str]`.
  - `scenario(parameters: Parameters, *, browser: bool = False) -> dict[str, Any]`.
  - `QUICK: Parameters` and `DEFAULT: Parameters`.

Values pinned by the spec and by `k6 x docs using-k6/scenarios/executors/<executor>`:

| Executor | Keys (`EXECUTOR_KEYS`) | Required |
| --- | --- | --- |
| `shared-iterations`, `per-vu-iterations` | `vus`, `iterations`, `maxDuration` | none |
| `constant-vus` | `vus`, `duration` | `duration` |
| `ramping-vus` | `startVUs`, `stages` | `stages` |
| `constant-arrival-rate` | `duration`, `rate`, `timeUnit`, `preAllocatedVUs`, `maxVUs` | `duration`, `rate`, `preAllocatedVUs` |
| `ramping-arrival-rate` | `stages`, `startRate`, `timeUnit`, `preAllocatedVUs`, `maxVUs` | `stages`, `preAllocatedVUs` |

- Minimums: `vus` 1, `iterations` 1, `startVUs` 0, `rate` 1, `startRate` 0, `preAllocatedVUs` 1, and `maxVUs` 1 and at least `preAllocatedVUs`. A stage target is at least 0.
- `K6_DEFAULTS`: `vus` 1, `iterations` 1, `maxDuration` `"10m"`, `startVUs` 1, `startRate` 0, `timeUnit` `"1s"`. An unset `maxVUs` equals `preAllocatedVUs`.
- Counts are decimal digits only. A duration matches `(?:\d+(?:\.\d+)?(?:ms|s|m|h))+` and is positive.
- Stage text is `<duration>:<target>` pairs joined by commas, with spaces around items stripped. `environment_variables` writes them back as `30s:5,1m:0`.

- [ ] **Step 1: Write the shared case table**

`src/tests/support/load-cases.json` is the parity contract that Task 4's Node
test also reads. Every case without `"error"` has `"source"` (`"default"`,
`"config"`, or `"parameters"`) and `"scenario"`; `"browser"` defaults to
false. The abbreviation `P` below stands for
`"PUNCH_LOAD": "parameters"` plus `"PUNCH_LOAD_EXECUTOR": "<executor>"`.

| Case name | `env` beyond `P` | browser | Expected |
| --- | --- | --- | --- |
| `no PUNCH_LOAD` | `{}` (no `P`) | false | default, `{"executor":"per-vu-iterations","vus":1,"iterations":1,"maxDuration":"10m"}` |
| `no PUNCH_LOAD, browser` | `{}` (no `P`) | true | the same plus `"options":{"browser":{"type":"chromium"}}` |
| `config` | `{"PUNCH_LOAD":"config"}` (no `P`) | true | config, scenario `null` |
| `quick` | shared-iterations; `VUS` 1, `ITERATIONS` 5, `MAX_DURATION` 5m | false | `{"executor":"shared-iterations","vus":1,"iterations":5,"maxDuration":"5m"}` |
| `quick, browser` | as `quick` | true | the same plus the browser option |
| `<executor>, required only` (six cases) | only the required keys: constant-vus `DURATION` 1m; ramping-vus `STAGES` `30s:5,2m:5,30s:0`; constant-arrival-rate `DURATION` 2m, `RATE` 1, `PRE_ALLOCATED_VUS` 2; ramping-arrival-rate `STAGES` `30s:10,1m:10`, `PRE_ALLOCATED_VUS` 5 | false | `executor` plus exactly those keys; stages as `[{"duration":"30s","target":5},...]` |
| `<executor>, all values` (six cases) | every key for the executor: per-vu `VUS` 2, `ITERATIONS` 10, `MAX_DURATION` 5m; ramping-vus `START_VUS` 0; arrival-rate `TIME_UNIT` 1s, `MAX_VUS` 6 or 20, `START_RATE` 0 | false | every key, with JSON numbers for counts |
| `ramping-vus, stages with spaces` | `STAGES` `30s:5, 1m:0`; add `"canonical": false` | false | stages `[{"duration":"30s","target":5},{"duration":"1m","target":0}]` |
| `error: unknown PUNCH_LOAD` | `{"PUNCH_LOAD":"fast"}` (no `P`) | | `"error": true` |
| `error: unknown executor` | executor `spike` | | `"error": true` |
| `error: missing executor` | `{"PUNCH_LOAD":"parameters"}` only | | `"error": true` |
| `error: stray value` | constant-vus; `DURATION` 1m, `RATE` 2 | | `"error": true` |
| `error: missing required` | constant-arrival-rate; `RATE` 1, `DURATION` 1m | | `"error": true` |
| `error: zero VUs` | shared-iterations; `VUS` 0 | | `"error": true` |
| `error: bad duration` | constant-vus; `DURATION` `2 minutes` | | `"error": true` |
| `error: bad stages` | ramping-vus; `STAGES` `30s-5` | | `"error": true` |
| `error: max below pre-allocated` | constant-arrival-rate; `DURATION` 1m, `RATE` 1, `PRE_ALLOCATED_VUS` 4, `MAX_VUS` 2 | | `"error": true` |
| `error: unknown variable` | shared-iterations; `PUNCH_LOAD_FOO` 1 | | `"error": true` |

File shape: `{"cases": [{"name": ..., "env": {...}, "browser": ..., "source": ..., "scenario": ...}, ...]}`.

- [ ] **Step 2: Write the failing tests**

```python
CASES = json.loads(
    (Path(__file__).resolve().parents[1] / "src/tests/support/load-cases.json").read_text()
)["cases"]


class SharedCaseTests(unittest.TestCase):
    def test_every_case_matches_the_python_model(self) -> None:
        for case in CASES:
            with self.subTest(case=case["name"]):
                if case.get("error"):
                    with self.assertRaises(LoadError):
                        parameters_from_environment(case["env"])
                    continue
                parameters = parameters_from_environment(case["env"])
                if case["source"] == "config":
                    self.assertIsNone(parameters)
                    continue
                self.assertEqual(case["source"], "default" if parameters is None else "parameters")
                built = scenario(parameters or DEFAULT, browser=case.get("browser", False))
                self.assertEqual(built, case["scenario"])

    def test_parameter_cases_round_trip_through_the_environment(self) -> None:
        for case in CASES:
            if case.get("error") or case["source"] != "parameters" or not case.get("canonical", True):
                continue
            with self.subTest(case=case["name"]):
                parameters = parameters_from_environment(case["env"])
                self.assertEqual(environment_variables(parameters), case["env"])


class ParameterTests(unittest.TestCase):
    def test_quick_and_default_are_the_named_shapes(self) -> None:
        self.assertEqual(scenario(QUICK), {"executor": "shared-iterations", "vus": 1, "iterations": 5, "maxDuration": "5m"})
        self.assertEqual(scenario(DEFAULT), {"executor": "per-vu-iterations", "vus": 1, "iterations": 1, "maxDuration": "10m"})

    def test_flags_follow_the_variable_names(self) -> None:
        self.assertEqual([value.flag for value in VALUES], [
            "--vus", "--iterations", "--max-duration", "--duration", "--start-vus", "--stages",
            "--rate", "--start-rate", "--time-unit", "--pre-allocated-vus", "--max-vus"])
        self.assertTrue(all(value.env.startswith("PUNCH_LOAD_") for value in VALUES))

    def test_errors_name_the_flag(self) -> None:
        with self.assertRaisesRegex(LoadError, "--rate"):
            parse_parameters("constant-vus", {"duration": "1m", "rate": "2"})
        with self.assertRaisesRegex(LoadError, "--duration"):
            parse_parameters("constant-vus", {})
        with self.assertRaisesRegex(LoadError, "--max-vus"):
            parse_parameters("constant-arrival-rate", {"duration": "1m", "rate": "1", "preAllocatedVUs": "4", "maxVUs": "2"})

    def test_parse_value_checks_one_value(self) -> None:
        self.assertEqual(parse_value("vus", "5"), 5)
        self.assertEqual(parse_value("stages", "30s:5, 1m:0"), (("30s", 5), ("1m", 0)))
        with self.assertRaisesRegex(LoadError, "--vus"):
            parse_value("vus", "0")
```

- [ ] **Step 3: Run the tests and watch them fail**

Run: `PYTHONPATH=src python3 -m unittest tests.test_load -v`
Expected: FAIL with `ModuleNotFoundError: No module named 'punch.load'`.

- [ ] **Step 4: Implement `punch/load.py`**

Implement the names in the Interfaces block. `parse_parameters` builds a
`Parameters` value; every error message names the flag (`Value.flag`) and,
for a stray or missing value, lists the executor's accepted flags.
`parameters_from_environment` returns `None` when `PUNCH_LOAD` is unset or
`config`. It raises `LoadError` for any other `PUNCH_LOAD` value and for any
`PUNCH_LOAD_*` name outside `VALUES` and `PUNCH_LOAD_EXECUTOR`. Move
`parse_duration` and its regexes here from `sizing.py`, and import it back in
`sizing.py` so `sizing.parse_duration` keeps working until Task 8.

- [ ] **Step 5: Run the tests and watch them pass**

Run: `PYTHONPATH=src python3 -m unittest tests.test_load tests.test_sizing -v`
Expected: PASS.

- [ ] **Step 6: Commit (Punch)**

```bash
git add src/punch/load.py src/punch/sizing.py src/tests/support/load-cases.json tests/test_load.py
git commit -m "feat(load): add the load parameters model and its shared case table"
```

### Task 3: Read k6 options JSON, peak VUs, and summaries

**Files:**
- Modify: `vendor/punch/src/punch/load.py`
- Test: `vendor/punch/tests/test_load.py`

**Interfaces:**
- Consumes: `Parameters`, `DEFAULT`, `LoadError`, and `parse_duration` from Task 2.
- Produces:
  - `parameters_from_config(config: Mapping[str, Any]) -> Parameters`.
  - `peak_vus(config: Mapping[str, Any]) -> int`. This is `scripts/pg/perf_workflow.py`'s `peak_vus` moved here, raising `LoadError`.
  - `describe(parameters: Parameters) -> str`.

`parameters_from_config` rules:
- **Exactly one scenario:** its executor plus that executor's `EXECUTOR_KEYS` values, validated by Task 2's rules. Stages come from `[{"duration", "target"}]`. Every other key (`options`, `exec`, `env`, `tags`, `startTime`, `gracefulStop`, `gracefulRampDown`) is ignored.
- **Zero or several scenarios:** `LoadError` naming the count.
- **No `scenarios` key:** k6's shortcut rules apply.
  - `stages` gives `ramping-vus`, with `vus` as `startVUs` (`k6 x docs using-k6/k6-options/reference`, Stages).
  - `iterations` gives `shared-iterations`, with `duration` as `maxDuration`.
  - `duration` alone gives `constant-vus`.
  - None of these gives `DEFAULT`.

- [ ] **Step 1: Write the failing tests**

```python
class ConfigTests(unittest.TestCase):
    def test_single_scenario_config_reads_as_parameters(self) -> None:
        config = {"scenarios": {"x": {"executor": "constant-arrival-rate", "rate": 2, "timeUnit": "1s", "duration": "2m", "preAllocatedVUs": 4, "maxVUs": 10}}}
        self.assertEqual(scenario(parameters_from_config(config)), config["scenarios"]["x"])

    def test_config_ignores_keys_that_are_not_load_values(self) -> None:
        config = {"scenarios": {"default": {"executor": "shared-iterations", "vus": 2, "iterations": 10, "maxDuration": "5m", "gracefulStop": "30s", "tags": {"a": "b"}, "options": {"browser": {"type": "chromium"}}}}}
        self.assertEqual(parameters_from_config(config), Parameters("shared-iterations", {"vus": 2, "iterations": 10, "maxDuration": "5m"}))

    def test_shortcuts_follow_k6(self) -> None:
        self.assertEqual(parameters_from_config({}), DEFAULT)
        self.assertEqual(parameters_from_config({"vus": 3, "iterations": 6}).executor, "shared-iterations")
        self.assertEqual(parameters_from_config({"vus": 3, "duration": "1m"}).executor, "constant-vus")
        ramp = parameters_from_config({"vus": 2, "stages": [{"duration": "30s", "target": 5}]})
        self.assertEqual((ramp.executor, ramp.values["startVUs"]), ("ramping-vus", 2))

    def test_two_scenarios_are_rejected(self) -> None:
        with self.assertRaisesRegex(LoadError, "2 scenarios"):
            parameters_from_config({"scenarios": {"a": {"executor": "shared-iterations"}, "b": {"executor": "shared-iterations"}}})

    def test_peak_vus(self) -> None:
        self.assertEqual(peak_vus({"scenarios": {"d": {"executor": "ramping-vus", "startVUs": 0, "stages": [{"duration": "30s", "target": 5}]}}}), 5)
        self.assertEqual(peak_vus({"scenarios": {"d": {"executor": "constant-arrival-rate", "preAllocatedVUs": 4, "maxVUs": 10}}}), 10)
        self.assertEqual(peak_vus({"scenarios": {"a": {"executor": "constant-vus", "vus": 2}, "b": {"executor": "shared-iterations", "vus": 3}}}), 5)


class DescribeTests(unittest.TestCase):
    def test_one_line_per_executor(self) -> None:
        self.assertEqual(describe(QUICK), "shared-iterations: 5 iterations shared by 1 VU (max 5m)")
        self.assertEqual(describe(parse_parameters("per-vu-iterations", {"vus": "2", "iterations": "10", "maxDuration": "5m"})), "per-vu-iterations: 10 iterations on each of 2 VUs (max 5m)")
        self.assertEqual(describe(parse_parameters("constant-vus", {"vus": "5", "duration": "1m"})), "constant-vus: 5 VUs for 1m")
        self.assertEqual(describe(parse_parameters("ramping-vus", {"startVUs": "0", "stages": "30s:5,2m:5,30s:0"})), "ramping-vus: from 0 VUs through 30s:5, 2m:5, 30s:0")
        self.assertEqual(describe(parse_parameters("constant-arrival-rate", {"rate": "20", "duration": "2m", "preAllocatedVUs": "10", "maxVUs": "50"})), "constant-arrival-rate: 20 iterations/1s for 2m (pre 10, max 50 VUs)")
        self.assertEqual(describe(parse_parameters("ramping-arrival-rate", {"stages": "30s:10,1m:10", "preAllocatedVUs": "5"})), "ramping-arrival-rate: from 0 iterations/1s through 30s:10, 1m:10 (pre 5, max 5 VUs)")
```

`describe` fills absent optional values from `K6_DEFAULTS` (and `maxVUs` from
`preAllocatedVUs`), and uses the singular for 1: `1 iteration`, `1 VU`.

- [ ] **Step 2: Run the tests and watch them fail**

Run: `PYTHONPATH=src python3 -m unittest tests.test_load -v`
Expected: FAIL with `ImportError` on `parameters_from_config`.

- [ ] **Step 3: Implement the three functions in `load.py`**

Move `peak_vus` from `scripts/pg/perf_workflow.py`. Keep its multi-scenario
sum and shortcut handling, and change `ValueError` to `LoadError`.

- [ ] **Step 4: Run the tests and watch them pass**

Run: `PYTHONPATH=src python3 -m unittest tests.test_load -v`
Expected: PASS.

- [ ] **Step 5: Commit (Punch)**

```bash
git add src/punch/load.py tests/test_load.py
git commit -m "feat(load): read single-scenario k6 options, peak VUs, and one-line summaries"
```

### Task 4: Shared k6 function and the applied-load record

**Files:**
- Create: `vendor/punch/src/tests/support/load.ts` (Punch)
- Modify: `vendor/punch/src/tests/support/report.ts` (Punch): `punchLoad` in `SummaryJson` and `buildSummaryJson`
- Create: `tests/performance/k6/support/load.ts` (Expresso): re-export, same header pattern as `support/report.ts`
- Create: `tests/performance/k6/tests/load.test.mjs` (Expresso)
- Modify: `tests/performance/k6/tests/summary-output.test.mjs` (Expresso), if it pins the summary keys

This task crosses repositories on purpose. The function lives in Punch, and
its Node test runs in Expresso's k6 package, because Punch's host has no
Node (rule 1).

**Interfaces:**
- Consumes: `load-cases.json` from Task 2.
- Produces, in TypeScript:

```ts
export interface LoadSettings { browser?: boolean }
export interface PunchLoad {
  source: "default" | "parameters" | "config";
  scenario: Record<string, unknown> | null;
}
export function buildLoad(
  env: Record<string, string | undefined>,
  settings?: LoadSettings,
): { options: { scenarios?: { default: Record<string, unknown> } }; record: PunchLoad };
export function loadOptions(settings?: LoadSettings): { scenarios?: { default: Record<string, unknown> } };
export function appliedLoad(): PunchLoad | null;
```

`buildLoad` is pure and implements Task 2's rules exactly. That means the same
keys, minimums, duration regex, stage parsing with spaces stripped, and
`maxVUs` at least `preAllocatedVUs`. It throws an `Error` naming the variable
on any bad value. `loadOptions` calls `buildLoad(__ENV, settings)`, stores
the record in a module-level variable, and returns `options`. `appliedLoad`
returns that variable, or `null` when `loadOptions` never ran. In
`report.ts`, `buildSummaryJson` adds `punchLoad: appliedLoad()`.

- [ ] **Step 1: Write the failing Node test**

```js
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { build } from "esbuild";

const [{ text }] = (await build({ entryPoints: ["support/load.ts"], bundle: true, format: "esm", platform: "node", write: false })).outputFiles;
const load = await import(`data:text/javascript;base64,${Buffer.from(text).toString("base64")}`);
const { cases } = JSON.parse(readFileSync(new URL("../../../../vendor/punch/src/tests/support/load-cases.json", import.meta.url)));

for (const c of cases) {
  test(`load case: ${c.name}`, () => {
    const settings = { browser: c.browser ?? false };
    if (c.error) {
      assert.throws(() => load.buildLoad(c.env, settings));
      return;
    }
    const { options, record } = load.buildLoad(c.env, settings);
    assert.equal(record.source, c.source);
    assert.deepEqual(record.scenario, c.scenario);
    assert.deepEqual(options, c.scenario ? { scenarios: { default: c.scenario } } : {});
  });
}

test("appliedLoad is null until loadOptions runs", () => {
  assert.equal(load.appliedLoad(), null);
});
```

- [ ] **Step 2: Run it and watch it fail**

Run: `cd tests/performance/k6 && npm test`
Expected: FAIL; esbuild cannot resolve `support/load.ts`.

- [ ] **Step 3: Implement `load.ts`, the `report.ts` field, and the Expresso re-export**

- [ ] **Step 4: Run the k6 package checks**

Run: `cd tests/performance/k6 && npm run typecheck && npm test && npm run build`
Expected: PASS. If `summary-output.test.mjs` compares the whole summary, add
`punchLoad: null` to its expected object.

- [ ] **Step 5: Commit both repositories**

```bash
cd vendor/punch && git add src/tests/support/load.ts src/tests/support/report.ts
git commit -m "feat(k6): add loadOptions and the punchLoad summary record"
cd ../.. && git add tests/performance/k6/support/load.ts tests/performance/k6/tests/
git commit -m "test(k6): pin loadOptions against Punch's shared load cases"
```

### Task 5: Named loads, config resolution, and the flag group

**Files:**
- Modify: `vendor/punch/src/punch/load.py`
- Test: `vendor/punch/tests/test_load.py`

**Interfaces:**
- Consumes: Tasks 2 and 3. Also `K6Job`, `JobError`, and `read_k6_config` from `punch.job`. Until Task 6 the baseline field is `job.k6_config`; Task 6 renames it.
- Produces:
  - `NAMED_LOADS = ("default", "quick", "baseline")`.
  - `Load(name: str, parameters: Parameters | None = None, config: Path | None = None)`, frozen. `name` is one of `NAMED_LOADS`, `"parameters"`, or `"config"`. Property `source` returns `"default"`, `"parameters"`, or `"config"`: quick and parameters are `"parameters"`; baseline and config are `"config"`.
  - `DEFAULT_LOAD = Load("default", DEFAULT)` and `QUICK_LOAD = Load("quick", QUICK)`.
  - `named_load(name: str, job: K6Job) -> Load`.
  - `baseline_load(job: K6Job) -> Load`. It raises `LoadError` naming `spec.k6.baseline` when the job has none.
  - `config_load(path: Path) -> Load`. It reads the file with `read_k6_config`; a `JobError` becomes a `LoadError`. The path is stored resolved.
  - `parameters_load(parameters: Parameters) -> Load`.
  - `load_parameters(load: Load) -> Parameters`. It returns the parameters, or `parameters_from_config` of the JSON.
  - `load_environment(load: Load) -> dict[str, str]`: `{}` for default, `environment_variables(...)` for parameters, and `{"PUNCH_LOAD": "config"}` for config.
  - `load_summary(load: Load) -> str`: `"<name>: <describe>"`, or for a JSON `"<name> <file name>: <describe>"`. A JSON with several scenarios gives `"<name> <file name>"`.
  - `load_flags(load: Load) -> list[str]`: the `./dev perf:<job>` and `punch run` flags that reproduce the load.
    - default: `[]`
    - quick: `["--quick"]`
    - baseline: `["--baseline"]`
    - config: `["--config", str(path)]`
    - parameters: `["--executor", e, "--vus", "5", ...]`, with values in `VALUES` order.
  - `load_evidence(load: Load) -> dict[str, Any]`: `{"name", "source", "summary"}`.
  - `check_reserved(options_dir: Path) -> None`. It raises `LoadError` when `default.json`, `quick.json`, or `baseline.json` sits directly beneath `options_dir`.
  - `discover_presets(options_dir: Path) -> list[Path]`. It calls `check_reserved`, then returns the sorted `*.json` files directly beneath `options_dir`, then the sorted `custom/*.json` files. A missing directory gives `[]`.
  - `resolve_config(value: str, options_dir: Path | None) -> Path`. Lookup order:
    1. `Path(value)` as a file;
    2. `options_dir / value` as a file that stays beneath `options_dir` (this covers `custom/status-regression.json`);
    3. `options_dir / f"{value}.json"`.

    Anything else raises `LoadError` naming all three forms.
  - `add_load_arguments(parser: argparse.ArgumentParser) -> None`. It adds one mutually exclusive group (`--quick`, `--baseline`, `--config VALUE`, `--executor NAME` with `choices=EXECUTORS`), plus one flag per `Value`. Every flag defaults to `None`.
  - `load_from_arguments(args: argparse.Namespace, job: K6Job, options_dir: Path | None = None) -> Load`.

The reserved-name rule lives in `check_reserved`, not in the job loader. The
job loader never sees an options directory; every place that lists or
resolves presets does.

- [ ] **Step 1: Write the failing tests**

```python
class LoadArgumentTests(unittest.TestCase):
    def parse(self, *argv: str) -> argparse.Namespace:
        parser = argparse.ArgumentParser()
        add_load_arguments(parser)
        return parser.parse_args(list(argv))

    def test_no_flag_is_the_default_load(self) -> None:
        self.assertEqual(load_from_arguments(self.parse(), self.job), DEFAULT_LOAD)

    def test_config_names_a_named_load(self) -> None:
        self.assertEqual(load_from_arguments(self.parse("--config", "quick"), self.job), QUICK_LOAD)
        self.assertEqual(load_from_arguments(self.parse("--config", "default"), self.job), DEFAULT_LOAD)
        self.assertEqual(load_from_arguments(self.parse("--config", "baseline"), self.job).name, "baseline")

    def test_config_resolves_a_custom_path_beneath_the_options_dir(self) -> None:
        load = load_from_arguments(self.parse("--config", "custom/x.json"), self.job, self.options_dir)
        self.assertEqual(load.config, (self.options_dir / "custom/x.json").resolve())

    def test_value_flag_needs_executor(self) -> None:
        with self.assertRaisesRegex(LoadError, "--executor"):
            load_from_arguments(self.parse("--vus", "5"), self.job)

    def test_named_loads_and_executor_are_exclusive(self) -> None:
        with self.assertRaises(SystemExit):
            self.parse("--quick", "--baseline")
        with self.assertRaises(SystemExit):
            self.parse("--quick", "--executor", "constant-vus")

    def test_baseline_without_spec_names_the_key(self) -> None:
        with self.assertRaisesRegex(LoadError, "spec.k6.baseline"):
            baseline_load(self.job_without_baseline)

    def test_reserved_preset_names_are_refused(self) -> None:
        (self.options_dir / "quick.json").write_text("{}")
        with self.assertRaisesRegex(LoadError, "quick.json"):
            discover_presets(self.options_dir)

    def test_flags_reproduce_a_parameters_load(self) -> None:
        load = load_from_arguments(self.parse("--executor", "constant-vus", "--vus", "5", "--duration", "2m"), self.job)
        self.assertEqual(load_flags(load), ["--executor", "constant-vus", "--vus", "5", "--duration", "2m"])
        self.assertEqual(load_environment(load)["PUNCH_LOAD"], "parameters")
        self.assertEqual(load_environment(QUICK_LOAD)["PUNCH_LOAD_ITERATIONS"], "5")
        self.assertEqual(load_environment(DEFAULT_LOAD), {})
```

`setUp` writes a temporary job YAML with a baseline JSON, a second job without
one, and an options directory holding `custom/x.json`. Reuse the YAML
fixture helpers that `tests/test_job.py` already has.

- [ ] **Step 2: Run the tests and watch them fail**

Run: `PYTHONPATH=src python3 -m unittest tests.test_load -v`
Expected: FAIL with `ImportError` on `Load`.

- [ ] **Step 3: Implement the Interfaces block**

- [ ] **Step 4: Run the tests and watch them pass**

Run: `PYTHONPATH=src python3 -m unittest tests.test_load -v`
Expected: PASS.

- [ ] **Step 5: Commit (Punch)**

```bash
git add src/punch/load.py tests/test_load.py
git commit -m "feat(load): add named loads, config resolution, and the shared load flags"
```

### Task 6: `spec.k6.baseline` replaces `spec.k6.config`

**Files:**
- Modify: `vendor/punch/src/punch/job.py` (`K6_KEYS`, `K6Job`, `load_job`)
- Modify (mechanical rename `k6_config` to `k6_baseline` only): `src/punch/load.py`, `src/punch/sizing.py`, `src/punch/menu.py`, `src/punch/workflow.py`, `src/punch/__main__.py`, `src/punch/execution.py`
- Test: `tests/test_job.py`, plus the fixture YAML strings in `tests/test_sizing.py`, `tests/test_menu.py`, `tests/test_workflow.py`, `tests/test_cli.py`, `tests/test_execution.py` (`config:` becomes `baseline:`)

**Interfaces:**
- Produces: `K6Job.k6_baseline: Path | None`, the resolved `spec.k6.baseline` file. `K6_KEYS = {"script", "baseline"}`.

Behaviour stays as it is: wherever Punch used `job.k6_config` as the default
config, it now uses `job.k6_baseline`. Task 7 changes the default.

- [ ] **Step 1: Write the failing tests**

```python
    def test_baseline_is_read_and_validated(self) -> None:
        job = load_job(self.write_job(k6_extra="    baseline: options/base.json\n"))
        self.assertEqual(job.k6_baseline, (self.root / "options/base.json").resolve())

    def test_config_key_names_its_replacement(self) -> None:
        with self.assertRaisesRegex(JobError, r"spec\.k6\.config .*spec\.k6\.baseline"):
            load_job(self.write_job(k6_extra="    config: options/base.json\n"))

    def test_missing_baseline_file_fails(self) -> None:
        with self.assertRaisesRegex(JobError, "spec.k6.baseline does not exist"):
            load_job(self.write_job(k6_extra="    baseline: options/none.json\n"))
```

Adapt `write_job` and `k6_extra` to the helper `tests/test_job.py` already
uses.

- [ ] **Step 2: Run them and watch them fail**

Run: `PYTHONPATH=src python3 -m unittest tests.test_job -v`
Expected: FAIL; `K6Job` has no `k6_baseline`.

- [ ] **Step 3: Implement**

`load_job` checks for `"config"` in the raw `spec.k6` mapping before
`_allowed_keys`, and raises `JobError("spec.k6.config was renamed to
spec.k6.baseline; rename the key")`. Then rename every use and every test
fixture.

- [ ] **Step 4: Run the whole Punch suite**

Run: the Punch suite and the ruff gates.
Expected: PASS.

- [ ] **Step 5: Commit (Punch)**

```bash
git add src tests
git commit -m "feat(job): spec.k6.baseline replaces spec.k6.config"
```

### Task 7: Compose runs carry the load, and the load check

**Files:**
- Modify: `vendor/punch/src/punch/execution.py` (`build_compose_run_command`, `execute_job`)
- Modify: `vendor/punch/src/punch/load.py` (`APPLIED_MISMATCH`, `applied_load_failure`)
- Modify the callers to pass `load=`, keeping their current behaviour. `src/punch/__main__.py` passes `config_load(config_path)` when `--config` is given, else `config_load(job.k6_baseline)` when the job has one, else `DEFAULT_LOAD`. `src/punch/menu.py` and `src/punch/workflow.py` wrap each config path in `config_load(...)`, and a `None` path becomes `DEFAULT_LOAD`.
- Test: `tests/test_execution.py`, `tests/test_load.py`

**Interfaces:**
- Consumes: `Load`, `DEFAULT_LOAD`, `load_environment`, and `scenario` from Tasks 2 and 5.
- Produces:
  - `build_compose_run_command(job, environment, *, container_name=None, data_env=None, load: Load = DEFAULT_LOAD) -> list[str]`. A JSON load is mounted at `K6_CONFIG_MOUNT` and passed as `--config`. `load_environment(load)` becomes `-e NAME=value` pairs after the data variables. There is no implicit job default.
  - `execute_job(..., load: Load = DEFAULT_LOAD)`, replacing `config`.
  - `APPLIED_MISMATCH = "the script did not apply the load parameters"`.
  - `applied_load_failure(summary_path: Path, parameters: Parameters) -> str | None`. It returns `f"{APPLIED_MISMATCH}: <reason>"` when the file is missing or unreadable, `punchLoad` is absent or null, its `source` is not `"parameters"`, or its scenario without `options` differs from `scenario(parameters)`. Otherwise it returns `None`.

Rules from the spec's Evidence section, in `execute_job`:
- **Before Docker:** a `parameters` load on a job with no `outputs.summary` fails with a message naming `outputs.summary`.
- **Before `Popen`:** for a `parameters` load, delete the job's summary file, if it exists.
- **After k6 exits 0:** after the data checks and before publishing datasets, a `parameters` load runs `applied_load_failure`. A failure fails the run, and no dataset is published.
- **Exit 0 only:** a non-zero exit keeps today's failure and skips the check.
- **No check for other loads:** `default` and `config` runs are not checked.

- [ ] **Step 1: Write the failing tests**

```python
    def test_default_load_passes_no_config_and_no_load_variables(self) -> None:
        command = build_compose_run_command(self.job, {})
        self.assertNotIn("--config", command)
        self.assertFalse(any(part.startswith("PUNCH_LOAD") for part in command))

    def test_parameters_load_passes_its_variables(self) -> None:
        command = build_compose_run_command(self.job, {}, load=QUICK_LOAD)
        self.assertIn("PUNCH_LOAD=parameters", command)
        self.assertIn("PUNCH_LOAD_ITERATIONS=5", command)

    def test_config_load_mounts_the_file_and_marks_it(self) -> None:
        command = build_compose_run_command(self.job, {}, load=config_load(self.config_path))
        self.assertIn("--config", command)
        self.assertIn("PUNCH_LOAD=config", command)

    def test_host_punch_load_variables_never_reach_compose(self) -> None:
        command = build_compose_run_command(self.job, {"PUNCH_LOAD": "parameters", "PUNCH_LOAD_VUS": "9"})
        self.assertFalse(any("PUNCH_LOAD" in part for part in command))

    def test_parameters_without_summary_output_fail_before_docker(self) -> None:
        with patch("punch.execution.subprocess.Popen") as popen:
            result = execute_job(self.job_without_summary, environment={}, load=QUICK_LOAD)
        popen.assert_not_called()
        self.assertIn("outputs.summary", result.failure)

    def test_a_matching_record_passes(self) -> None: ...        # fake k6 writes punchLoad = scenario(QUICK)
    def test_a_missing_record_fails_with_the_mismatch(self) -> None: ...  # fake k6 writes punchLoad: null
    def test_a_stale_summary_cannot_pass(self) -> None: ...     # matching file exists before the run; fake k6 writes none
    def test_threshold_failure_reports_the_k6_exit_code(self) -> None: ...  # fake exits 99, no summary: failure names exit 99
```

The last four follow the fake-process pattern that
`test_reader_error_after_data_record_fails_without_publishing` already uses
(`patch("punch.execution.subprocess.Popen", ...)`). The fake writes, or does
not write, the summary file. Assert `result.passed` and that
`APPLIED_MISMATCH in result.failure` where relevant. In
`tests/test_load.py`, add one direct test of `applied_load_failure` for a
record whose scenario has an extra `options` key and otherwise matches; it
returns `None`.

- [ ] **Step 2: Run them and watch them fail**

Run: `PYTHONPATH=src python3 -m unittest tests.test_execution tests.test_load -v`
Expected: FAIL; `build_compose_run_command()` takes no `load`.

- [ ] **Step 3: Implement, and update the callers**

- [ ] **Step 4: Run the whole Punch suite**

Expected: PASS, including `tests/test_cli.py` and `tests/test_menu.py` with their updated call sites.

- [ ] **Step 5: Commit (Punch)**

```bash
git add src tests
git commit -m "feat(execution): pass the load to compose and fail runs that ignore its parameters"
```

### Task 8: Sizing on the load model

**Files:**
- Modify: `vendor/punch/src/punch/sizing.py`
- Modify the callers to pass a `Load` and use `plan.load`: `src/punch/__main__.py`, `src/punch/menu.py`, `src/punch/workflow.py`
- Test: `tests/test_sizing.py`, plus updates in `tests/test_cli.py`, `tests/test_menu.py`, `tests/test_workflow.py`

**Interfaces:**
- Consumes: `Load`, `Parameters`, `load_parameters`, `load_summary`, `load_evidence`, `parameters_load`, and `parse_duration`.
- Produces:
  - `SizingPlan(producer, target, datasets, target_load: Load, rows_needed, margin, iterations, vus, estimated_seconds)`. Property `parameters -> Parameters` is `shared-iterations` with `vus`, `iterations`, and `maxDuration = f"{maxSeconds + 30}s"`. Whole seconds print without a decimal, so 270 gives `"300s"`. Property `load -> Load` is `parameters_load(self.parameters)`.
  - `rows_for(job: K6Job, parameters: Parameters) -> int`: rows one run reads or writes, one per iteration, using the spec's table.
  - `rows_needed(target: K6Job, load: Load) -> int`, which wraps `rows_for` and turns a `LoadError` into a `SizingError`.
  - `size_producer(producer: K6Job, target_name: str, catalog: JobCatalog, target_load: Load) -> SizingPlan`.
  - `written_rows_warning(producer: K6Job, producer_load: Load, reader: K6Job, reader_load: Load) -> str | None`. It returns a warning naming both jobs, both load names, and both counts when both can be counted and the producer writes fewer rows. It returns `None` otherwise, including on `SizingError` or `LoadError`.
  - `sizing_evidence` keys:
    - `target`
    - `datasets`
    - `targetLoad` (from `load_evidence`)
    - `rowsNeeded`
    - `margin`
    - `producerIterations`
    - `producerVus`
    - `producedRows`
    - `short`
- Removed: `SHORTCUT_KEYS`, `KEPT_SCENARIO_KEYS`, `ESTIMABLE_EXECUTORS`, `target_shape`, `producer_config`, `write_producer_config`, `SizingPlan.config`, `SizingPlan.shape`, and `SizingPlan.preset`. Callers stop writing `k6-config-<job>.json` and run `plan.load`.

`rows_for` uses `K6_DEFAULTS` for absent values.
- **Duration and ramping-vus rows** need `job.sizing.iteration_seconds`; without it, a `SizingError` names `sizing.iterationSeconds`.
- **Ramping executors** integrate a piecewise-linear curve. It starts at `startVUs` (default 1) or `startRate` (default 0) and moves linearly to each stage's target over the stage's duration.
- **Arithmetic** uses `Fraction`; the result is rounded up with `math.ceil`.

- [ ] **Step 1: Write the failing tests**

```python
    def test_rows_per_executor(self) -> None:
        cases = [
            (parse_parameters("shared-iterations", {"iterations": "7"}), 7),
            (parse_parameters("per-vu-iterations", {"vus": "2", "iterations": "10"}), 20),
            (parse_parameters("constant-vus", {"vus": "5", "duration": "1m"}), 273),        # 300 / 1.1
            (parse_parameters("ramping-vus", {"startVUs": "0", "stages": "30s:5,2m:5,30s:0"}), 682),  # 750 / 1.1
            (parse_parameters("constant-arrival-rate", {"rate": "1", "duration": "2m", "preAllocatedVUs": "2"}), 120),
            (parse_parameters("ramping-arrival-rate", {"stages": "1m:10", "preAllocatedVUs": "5"}), 300),
        ]
        for parameters, rows in cases:
            with self.subTest(executor=parameters.executor):
                self.assertEqual(rows_for(self.target, parameters), rows)  # target iterationSeconds 1.1

    def test_sized_producer_runs_shared_iterations_with_maxseconds_plus_30(self) -> None:
        plan = size_producer(self.producer, "target", self.catalog, parameters_load(parse_parameters("constant-arrival-rate", {"rate": "1", "duration": "2m", "preAllocatedVUs": "2"})))
        self.assertEqual((plan.rows_needed, plan.iterations), (120, 138))
        self.assertEqual(scenario(plan.parameters), {"executor": "shared-iterations", "vus": plan.vus, "iterations": 138, "maxDuration": "300s"})
        self.assertEqual(plan.load.source, "parameters")

    def test_target_without_iteration_seconds_is_not_sized_for_duration_loads(self) -> None: ...
    def test_written_rows_warning_names_both_counts(self) -> None: ...  # producer shared-iterations 10 vs reader 120 rows
    def test_written_rows_warning_is_silent_when_enough(self) -> None: ...
```

Build `self.producer`, `self.target`, and `self.catalog` with the fixture
helpers `tests/test_sizing.py` has today. The target uses
`iterationSeconds: 1.1` and `margin: 0.15`; the producer uses
`maxSeconds: 270`. Update the existing tests that used `target_shape`,
`producer_config`, or a config `dict` to pass a `Load`.

- [ ] **Step 2: Run them and watch them fail**

Run: `PYTHONPATH=src python3 -m unittest tests.test_sizing -v`
Expected: FAIL with `ImportError` on `rows_for`.

- [ ] **Step 3: Implement, and update the three callers**

In `__main__.py`, the `--size-for` target load is `config_load(config_path)`
when `--config` is given, else `baseline_load(target)` when the target has a
baseline, else `DEFAULT_LOAD`. Task 10 replaces this with the flag group.

- [ ] **Step 4: Run the whole Punch suite**

Expected: PASS. Update `tests/test_cli.py`'s sizing evidence expectation
(today `"shape"` and `"preset": "target-shape"`) to the new keys.

- [ ] **Step 5: Commit (Punch)**

```bash
git add src tests
git commit -m "feat(sizing): size from any single-scenario load and run producers as load parameters"
```

### Task 9: Punch workflows on loads

**Files:**
- Modify: `vendor/punch/src/punch/workflow.py`
- Test: `tests/test_workflow.py`

**Interfaces:**
- Consumes: `Load`, `named_load`, `DEFAULT_LOAD`, `load_evidence`, `load_summary`, `NAMED_LOADS`, `size_producer`, `rows_needed`, and `written_rows_warning`.
- Produces:
  - `AUTO = "auto"`.
  - `StepLoad = Load | str`. A string is `AUTO` or one of `NAMED_LOADS`, resolved per job.
  - `WorkflowStep.load: StepLoad`. `WorkflowStep.resolved: Load` defaults to `DEFAULT_LOAD`. The `config` and `config_path` fields go away.
  - `plan_workflow(jobs: Sequence[str], loads: Sequence[StepLoad], catalog: JobCatalog) -> WorkflowPlan`.
  - `run_workflow(...)`, with an unchanged signature. It passes `load=step.resolved` and writes no files besides the evidence.
  - Step evidence: `"requested"` (the string, or the `Load.name`), `"load"` (`load_evidence(step.resolved)`), `"label"`, `"config"` (the display path when `step.resolved.config` is set, else `None`), plus today's other keys. `_load_text` goes away.

Rules:
- **Named load strings** resolve with `named_load(name, job)`. A `LoadError` becomes a plan error for that step.
- **An `AUTO` step with a sizing reader** is sized for `reader.resolved`. Otherwise, or when `SizingError` stops sizing, it runs `DEFAULT_LOAD`; the warning ends with `"it runs default"`.
- **Unsized writer steps** get a plan warning from `written_rows_warning` against their first reader.
- **`step_label`** of a sized step is unchanged; any other step is labelled `load_summary(step.resolved)`.

- [ ] **Step 1: Write the failing tests**

```python
    def test_baseline_strings_resolve_per_job(self) -> None:
        plan = plan_workflow(["producer", "consumer"], ["baseline", "baseline"], self.catalog)
        self.assertEqual([step.resolved.config for step in plan.steps], [self.producer_baseline, self.consumer_baseline])

    def test_auto_writer_is_sized_for_the_readers_load_as_parameters(self) -> None:
        plan = plan_workflow(["producer", "consumer"], [AUTO, QUICK_LOAD], self.catalog)
        self.assertEqual(plan.steps[0].resolved.source, "parameters")
        self.assertEqual(plan.steps[0].sizing.rows_needed, 5)

    def test_auto_step_with_nothing_to_size_runs_default(self) -> None:
        plan = plan_workflow(["consumer"], [AUTO], self.catalog_without_producer_link)
        self.assertEqual(plan.steps[0].resolved, DEFAULT_LOAD)

    def test_sizing_off_short_writer_warns(self) -> None:
        plan = plan_workflow(["producer", "consumer"], [QUICK_LOAD, self.big_reader_load], self.catalog)
        self.assertTrue(any("writes" in w and "reads" in w for w in plan.warnings))

    def test_run_passes_the_resolved_load_and_writes_no_config(self) -> None: ...  # patch execute_job; assert load kwarg; no k6-config-*.json in state_dir
    def test_evidence_records_the_load(self) -> None: ...  # steps[0]["load"]["source"] == "parameters"
```

- [ ] **Step 2: Run them and watch them fail**

Run: `PYTHONPATH=src python3 -m unittest tests.test_workflow -v`
Expected: FAIL.

- [ ] **Step 3: Implement**

- [ ] **Step 4: Run the whole Punch suite**

Expected: PASS. `menu.py` still calls `plan_workflow` with paths or `None`
until Task 11; adapt that call minimally (a path becomes `config_load(path)`,
and `None` becomes `"baseline"`) so the suite stays green.

- [ ] **Step 5: Commit (Punch)**

```bash
git add src tests
git commit -m "feat(workflow): plan and run Punch workflows on loads"
```

### Task 10: `punch run` flags and evidence

**Files:**
- Modify: `vendor/punch/src/punch/__main__.py` (`build_parser`, `cmd_run`, `_evidence_result`)
- Test: `tests/test_cli.py`

**Interfaces:**
- Consumes: `add_load_arguments`, `load_from_arguments`, `load_evidence`, `size_producer`, and `SizingPlan.load`.
- Produces:
  - `punch run` takes the shared flag group instead of its own `--config`.
  - `_evidence_result(..., load: Load | None = None)` adds `"load": load_evidence(load)`, and keeps `"config"` only when `load.config` is set.

Rules:
- **Each runnable job** gets `load_from_arguments(args, job)`. A `LoadError` becomes that job's failed evidence entry, before Docker.
- **With `--size-for TARGET`,** the flags describe the target, through `load_from_arguments(args, target)`, and the producer runs `sizing_plan.load`.
- **Help text:** `--size-for` says that the load flags describe the target's load, and that no flag means the target's `default`.

- [ ] **Step 1: Write the failing tests**

```python
    def test_quick_reaches_compose_as_parameters(self) -> None: ...      # run a fixture job with --quick; recorded command has PUNCH_LOAD=parameters
    def test_bare_run_is_the_default_load(self) -> None: ...             # evidence results[0]["load"]["name"] == "default"; no --config
    def test_bundled_fixture_with_quick_fails_before_docker(self) -> None: ...  # fixture without outputs.summary; failure names outputs.summary
    def test_size_for_reads_the_target_load_from_flags(self) -> None: ...  # --size-for consumer --executor shared-iterations --iterations 4
    def test_stray_value_flag_fails_before_docker(self) -> None: ...     # --executor constant-vus --duration 1m --rate 2 -> exit 1, names --rate
```

Use the fake-docker pattern `tests/test_cli.py` already uses for the sizing
tests near its line 560.

- [ ] **Step 2: Run them and watch them fail**

Run: `PYTHONPATH=src python3 -m unittest tests.test_cli -v`
Expected: FAIL.

- [ ] **Step 3: Implement**

- [ ] **Step 4: Run the whole Punch suite**

Expected: PASS.

- [ ] **Step 5: Commit (Punch)**

```bash
git add src/punch/__main__.py tests/test_cli.py
git commit -m "feat(cli): share the load flags on punch run and record the load in evidence"
```

### Task 11: Menu load picker and step-by-step builder

**Files:**
- Modify: `vendor/punch/src/punch/menu.py`
- Test: `tests/test_menu.py`

**Interfaces:**
- Consumes: `discover_presets`, `named_load`, `config_load`, `parameters_load`, `parse_value`, `parse_parameters`, `describe`, `load_summary`, `EXECUTOR_KEYS`, `REQUIRED_KEYS`, `K6_DEFAULTS`, `VALUES`, `size_producer`, `plan_workflow`, and `AUTO`.
- Produces (private to the menu):
  - `EXECUTOR_LABELS: dict[str, str]`, with the six plain-word labels from the spec's menu block.
  - `_choose_load(job: K6Job, options_dir: Path, title: str) -> Load`.
  - `_build_parameters(job: K6Job) -> Parameters`.
  - `_offer_save(job: K6Job, options_dir: Path) -> Path | None`.
- Removed: `discover_options`, `_default_config_entry`, `_choose_options`, `_choose_target_preset`, and `DEFAULT_STATE_DIR`'s use for configs.

Behaviour, from the spec's Menu section:
- **Entries and cursor.** `_choose_load` offers `Default (1 iteration)`, `Quick check (5 iterations)`, `Baseline (<describe>)`, `Preset file...`, and `Build step by step...`, with the cursor on Default.
  - `Baseline` is absent when the job has no baseline.
  - `Preset file...` lists `discover_presets` entries, showing a top-level file by its stem and a custom file as `custom/<name>`.
- **Prompts.**
  - `_build_parameters` asks for the executor, then each of `EXECUTOR_KEYS[executor]` in order.
  - A prompt's default is the baseline's value when the baseline has the same executor; otherwise it is `K6_DEFAULTS`, or empty for a required key.
  - Enter on a k6 default leaves the key unset; Enter on a baseline default keeps that value.
  - A failing `parse_value` prints the error and asks again.
  - Stages are asked one `<duration>:<target>` pair at a time until an empty line.
  - A cross-field error from `parse_parameters` asks for `--max-vus` again.
- **Before Docker.** The menu prints `load_summary(load)` before `confirm_docker_run`.
- **Save offer.** It comes after a step-by-step run that passed.
  - The name must match `[a-z0-9-]+`, and the menu never overwrites an existing file.
  - The file is `options_dir/custom/<name>.json`, holding `{"scenarios": {"default": <punchLoad.scenario from the job's summary>}}`.
- **Sizing.** `Size for a target job` picks the target load with `_choose_load(target, ...)`. On `SizingError`, it prints the reason and asks again.
- **Run workflow.** The last step uses `_choose_load`. With sizing on, the loads are `[AUTO] * (n - 1) + [load]`. With sizing off, a named load passes its name string to every step, and any other load passes the same `Load` to every step.

- [ ] **Step 1: Write the failing tests**

```python
    def test_enter_on_the_load_picker_runs_default(self) -> None: ...          # _select returns 0 -> DEFAULT_LOAD
    def test_baseline_entry_is_absent_without_a_baseline(self) -> None: ...
    def test_preset_list_includes_custom_files(self) -> None: ...              # entries contain "custom/x"
    def test_builder_asks_only_the_executors_values(self) -> None: ...         # constant-vus -> prompts for vus, duration only
    def test_builder_defaults_come_from_a_matching_baseline(self) -> None: ...
    def test_required_value_is_asked_again_until_valid(self) -> None: ...      # prompt answers "", "2 minutes", "2m"
    def test_stages_are_entered_one_pair_at_a_time(self) -> None: ...          # "30s:5", "1m:0", "" -> two stages
    def test_save_writes_the_recorded_scenario(self) -> None: ...              # summary punchLoad scenario with options -> custom/<name>.json equal
    def test_save_refuses_an_existing_name(self) -> None: ...
    def test_workflow_sizing_off_passes_named_loads_by_name(self) -> None: ... # patch plan_workflow; loads == ["baseline", "baseline"]
```

Drive `_select` and `_prompt` through the patching style `tests/test_menu.py`
uses today.

- [ ] **Step 2: Run them and watch them fail**

Run: `PYTHONPATH=src python3 -m unittest tests.test_menu -v`
Expected: FAIL.

- [ ] **Step 3: Implement**

- [ ] **Step 4: Run the whole Punch suite**

Expected: PASS.

- [ ] **Step 5: Commit (Punch)**

```bash
git add src/punch/menu.py tests/test_menu.py
git commit -m "feat(menu): pick a load, build one step by step, and save it as a custom config"
```

### Task 12: Kubernetes step, Punch docs, and the Punch gate

**Files:**
- Modify: `vendor/punch/k8s/k6-run.sh`: export `PUNCH_LOAD=config` in the branch that adds `--config`
- Test: `vendor/punch/tests/test_k8s_run_script.py`
- Create: `vendor/punch/docs/decisions/0008-load-parameters.md`
- Modify: `vendor/punch/docs/specs/spec-native-k6-config.md` (a one-line banner at the top only)
- Modify: `vendor/punch/README.md`, `vendor/punch/k8s/README.md`, and `vendor/punch/docs/architecture/reference-architecture-and-implementation-guide.md`, wherever they describe `spec.k6.config`, `--config` as the only load, or generated sizing configs

- [ ] **Step 1: Write the failing tests**

```python
    def test_a_config_marks_the_load_as_config(self) -> None:
        self.run_script(PUNCH_CONFIG="5-iterations")
        self.assertIn("PUNCH_LOAD=config", self.env_file.read_text())

    def test_no_config_leaves_the_load_unset(self) -> None:
        self.run_script()
        self.assertNotIn("PUNCH_LOAD=", self.env_file.read_text())
```

Use the fake-k6 helpers in the file (`self.env_file` records the environment).

- [ ] **Step 2: Run them and watch them fail; implement; run them and watch them pass**

Run: `PYTHONPATH=src python3 -m unittest tests.test_k8s_run_script -v`

- [ ] **Step 3: Write the docs**

Load the `technical-writing` and `recording-decisions` skills.
- **ADR 0008** follows the shape of `0007-job-terminology.md`. It records:
  - three named loads;
  - load parameters as `PUNCH_LOAD_*` variables, read by `loadOptions`, beside `--config`;
  - why the 2026-10-09 "config file only" decision is partly reversed (sizing edited JSON, browser twins, no step-by-step loads);
  - the costs from the spec's "Known costs" section.
- **Banner:** `> NOTE: partly superseded by ADR 0008 (load parameters); the decision below stays as written.` Edit nothing else in that spec.
- **`tests/test_ci_contract.py`** pins phrases in some docs; keep them.
- **Find the rest:** `grep -rn -E "spec\.k6\.config|k6_config|write_producer_config|k6-config-" README.md k8s docs/architecture docs/jobs` lists the other descriptive lines to update. Leave everything under `docs/specs/` and `docs/decisions/` alone, apart from the banner.

- [ ] **Step 4: Run the full Punch gate**

Run: the Punch suite, `ruff check src tests`, and `ruff format --check src tests`.
Expected: PASS, with no warnings.

- [ ] **Step 5: Commit (Punch)**

```bash
git add k8s/k6-run.sh tests/test_k8s_run_script.py docs README.md k8s/README.md
git commit -m "docs: record load parameters (ADR 0008) and mark config-only runs on k8s"
```

Do not push yet. Task 20 pushes Punch after the Expresso tasks prove it.

---

## Phase B: Expresso

All commands in this phase run from the repository root unless a step says
otherwise.

### Task 13: Baselines and scenarios

**Files:**
- Create: `tests/performance/k6/options/baseline/<job>.json`, nine files
- Modify: `tests/performance/k6/jobs/*.yaml`, nine files: `k6.config` becomes `k6.baseline: tests/performance/k6/options/baseline/<job>.json`; the `maxSeconds` comment becomes `# a sized run's maxDuration is maxSeconds + 30 s`
- Modify: `tests/performance/k6/scenarios/*/*.ts`, nine files: spread `...loadOptions()` first in `options`, or `...loadOptions({ browser: true })` in the two browser scenarios; fix any comment that names `options/5-iterations.json` as the default
- Test: `scripts/pg/tests/test_k6_jobs.py`

Each baseline is `{"scenarios": {"default": {...}}}` with exactly these
values from the spec's baseline table. The two browser files add
`"options": {"browser": {"type": "chromium"}}`.

| Job | Scenario |
| --- | --- |
| `http-purchase` | `ramping-vus`, `startVUs` 0, stages `30s:5`, `2m:5`, `30s:0` |
| `http-purchase-registered` | `ramping-vus`, `startVUs` 0, stages `30s:3`, `2m:3`, `30s:0` |
| `http-cart` | `constant-arrival-rate`, `rate` 2, `timeUnit` `1s`, `duration` `2m`, `preAllocatedVUs` 4, `maxVUs` 10 |
| `http-auth-login` | `constant-arrival-rate`, `rate` 2, `timeUnit` `1s`, `duration` `1m`, `preAllocatedVUs` 4, `maxVUs` 10 |
| `http-orders` | `constant-arrival-rate`, `rate` 1, `timeUnit` `1s`, `duration` `2m`, `preAllocatedVUs` 2, `maxVUs` 6 |
| `http-orders-status` | `per-vu-iterations`, `vus` 2, `iterations` 10, `maxDuration` `5m` (equal to `custom/status-regression.json`, which stays) |
| `http-me-hot-status` | `constant-vus`, `vus` 5, `duration` `1m` |
| `browser-cart` | `shared-iterations`, `vus` 2, `iterations` 10, `maxDuration` `5m`, browser option |
| `browser-purchase` | `constant-vus`, `vus` 2, `duration` `1m`, browser option |

- [ ] **Step 1: Write the failing tests**

In `test_k6_jobs.py`:
- Replace `expected_config` with an `expected_baseline` mapping from job name to the scenario dictionary above.
- Assert that `json.loads(job.k6_baseline.read_text())` equals `{"scenarios": {"default": expected_baseline[name]}}`.
- Assert that `job.k6_baseline == PERF_OPTIONS_DIR / "baseline" / f"{name}.json"`.
- Add `self.assertIn("...loadOptions(", scenario_source)`, plus `self.assertIn("loadOptions({ browser: true })", scenario_source)` for the browser jobs.
- Keep the two existing source guards.
- Rewrite the comment that says the shape is never an environment variable: the shape comes from `loadOptions` or `k6 run --config`.

Add:

```python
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
                plan = size_producer(catalog.jobs[producer], target, catalog, baseline_load(catalog.jobs[target]))
                self.assertEqual((plan.rows_needed, plan.iterations, plan.vus), (rows, iterations, vus))
                self.assertEqual(math.ceil(plan.estimated_seconds), seconds)
```

- [ ] **Step 2: Run them and watch them fail**

Run: `cd scripts && python3 -m unittest pg.tests.test_k6_jobs -v`
Expected: FAIL; the jobs still declare `config:`.

- [ ] **Step 3: Write the nine baselines, edit the nine YAMLs and the nine scenarios**

- [ ] **Step 4: Run the checks**

Run: `cd scripts && python3 -m unittest pg.tests.test_k6_jobs -v`, then
`cd tests/performance/k6 && npm run typecheck && npm test && npm run build`.
Expected: PASS for both.

- [ ] **Step 5: Commit (Expresso)**

```bash
git add tests/performance/k6/options/baseline tests/performance/k6/jobs tests/performance/k6/scenarios scripts/pg/tests/test_k6_jobs.py
git commit -m "feat(perf): give every job a baseline and read loads through loadOptions"
```

### Task 14: `./dev perf:<job>` load flags

**Files:**
- Modify: `scripts/pg/k6runner.py` (`_parse_data_args`, `execute_k6`; remove `resolve_config`)
- Modify: `scripts/pg/perf.py` (docstring: `--config` stays, and the load flags pass straight through)
- Test: `scripts/pg/tests/test_k6runner.py`

**Interfaces:**
- Consumes: `add_load_arguments`, `load_from_arguments`, `load_summary`, and `LoadError`.
- Produces: `execute_k6(job_name, args, *, extra_env=None, default_port=BFF_PORT, interactive=True)`, with an unchanged signature. The load comes from `load_from_arguments(parsed, job, PERF_OPTIONS_DIR)` and goes to both `build_compose_run_command` and `execute_job` as `load=`. The `Config  :` info line becomes `Load    : <load_summary>`.

- [ ] **Step 1: Write the failing tests**

```python
    def test_no_load_flag_runs_the_default_load(self) -> None: ...                     # patched execute_job got load == DEFAULT_LOAD
    def test_quick_runs_the_quick_load(self) -> None: ...
    def test_baseline_runs_the_jobs_baseline(self) -> None: ...                       # load.config == PERF_OPTIONS_DIR / "baseline/http-cart.json"
    def test_config_custom_path_resolves_from_scripts(self) -> None: ...              # cwd scripts/; --config custom/status-regression.json
    def test_executor_flags_reach_execute_job_as_parameters(self) -> None: ...
    def test_stray_flag_fails_before_docker(self) -> None: ...                        # returns (1, None); execute_job not called; error names --rate
    def test_quick_with_baseline_is_a_usage_error(self) -> None: ...                  # SystemExit 2
```

Follow the patching style already in `test_k6runner.py`.

- [ ] **Step 2: Run them and watch them fail**

Run: `cd scripts && python3 -m unittest pg.tests.test_k6runner -v`

- [ ] **Step 3: Implement**

A `LoadError` joins the existing `(JobError, CatalogError, ValueError)`
handling. `LoadError` is a `ValueError`, so the existing `except` already
catches it.

- [ ] **Step 4: Run them and watch them pass**

Run: `cd scripts && python3 -m unittest pg.tests.test_k6runner -v`
Expected: PASS.

- [ ] **Step 5: Commit (Expresso)**

```bash
git add scripts/pg/k6runner.py scripts/pg/perf.py scripts/pg/tests/test_k6runner.py
git commit -m "feat(perf): add the shared load flags to ./dev perf:<job>"
```

### Task 15: Spec document version 3

**Files:**
- Modify: `scripts/pg/perf_spec.py`
- Test: `scripts/pg/tests/test_perf_spec.py`

**Interfaces:**
- Produces:
  - `SPEC_VERSION = 3`.
  - Mode constants `AUTO`, `DEFAULT = "default"`, `QUICK = "quick"`, `BASELINE = "baseline"`, `PRESET`, `CUSTOM`, and `PARAMETERS = "parameters"`. `LOAD_MODES` lists all seven.
  - `StepRequest(job: str, mode: str = AUTO, value: Optional[str] = None, parameters: Optional[Dict[str, Any]] = None)`, frozen. `to_json` writes `{"mode": "parameters", "parameters": {...}}` for parameters.
  - `PRESET_LABELS` and `preset_name` stay until Task 18.

Rules:
- `auto`, `default`, `quick`, and `baseline` take exactly `{"mode"}`.
- `parameters` takes exactly `{"mode", "parameters"}`. Its object needs a string `executor`, and every other value must be a string or an integer, never a boolean. `pg.perf_workflow` checks the values themselves through Punch.
- Versions 1 and 2 fail with a message naming version 3.

- [ ] **Step 1: Write the failing tests**

```python
    def test_version_3_round_trips_every_mode(self) -> None:
        steps = [StepRequest("a"), StepRequest("b", DEFAULT), StepRequest("c", QUICK), StepRequest("d", BASELINE),
                 StepRequest("e", PRESET, "5-vu-5m"), StepRequest("f", CUSTOM, "custom/x.json"),
                 StepRequest("g", PARAMETERS, parameters={"executor": "constant-vus", "vus": 5, "duration": "2m"})]
        self.assertEqual(parse_spec(spec_document(steps[:4])), steps[:4])
        self.assertEqual(spec_document(steps[6:])["steps"][0]["load"], {"mode": "parameters", "parameters": {"executor": "constant-vus", "vus": 5, "duration": "2m"}})

    def test_version_2_names_version_3(self) -> None:
        with self.assertRaisesRegex(SpecError, '"version": 3'):
            parse_spec({"version": 2, "steps": [{"job": "a", "load": {"mode": "auto"}}]})

    def test_parameters_need_an_executor_and_plain_values(self) -> None: ...  # missing executor; True value; nested list -> SpecError
```

`MAX_STEPS` is 4, so `parse_spec` takes at most four steps. Split the
round-trip into two documents of at most four steps each.

- [ ] **Step 2: Run them and watch them fail; implement; run them and watch them pass**

Run: `cd scripts && python3 -m unittest pg.tests.test_perf_spec -v`

- [ ] **Step 3: Commit (Expresso)**

```bash
git add scripts/pg/perf_spec.py scripts/pg/tests/test_perf_spec.py
git commit -m "feat(perf): spec document version 3 with named and parameter loads"
```

### Task 16: `./dev perf:workflow` on loads

**Files:**
- Modify: `scripts/pg/perf_workflow.py`
- Test: `scripts/pg/tests/test_perf_workflow.py`, plus any `test_perf_forms.py` and `test_perf_dispatch.py` assertions that read `Step.shape` or `k6Config`

**Interfaces:**
- Consumes:
  - From Punch: `Load`, `DEFAULT_LOAD`, `QUICK_LOAD`, `named_load`, `config_load`, `parameters_load`, `parse_parameters`, `load_flags`, `load_summary`, `load_evidence`, `peak_vus`, `scenario`, `add_load_arguments`, `NAMED_LOADS`, `size_producer`, `rows_needed`, `written_rows_warning`, and `sizing_evidence`.
  - From Task 15: the modes.
- Produces:
  - `shapes(options_dir) -> Tuple[str, ...]`, which now returns `(auto, default, quick, baseline, *non-browser preset stems)`.
  - `parse_steps(raw) -> List[StepRequest]`: a named-load suffix becomes its mode, and any other suffix becomes `PRESET`.
  - `Step`:
    - `request: StepRequest`;
    - `load: Optional[Load]` (resolved; `None` until an auto step is resolved);
    - `sizing`;
    - `sized_for`;
    - `produce`, `reads`, `defaults`, `readers`, `rows_needed`;
    - `label()`, which replaces `shape_label()`;
    - `run_args()`, which returns `load_flags(self.load)` plus `--produce` and `--data` and writes no file.
  - `request_from_arguments(args: argparse.Namespace, job_name: str, options_dir: Path) -> Optional[StepRequest]`: the last step's request from the shared load flags, or `None` when no load flag was given.
- Removed: `peak_vus`, `_whole`, `_stages_peak`, and `_scenario_peak` (now in Punch); `Step.config`, `Step.config_path`, and `Step.shape`; the sized `step-N-<job>.k6-config.json` files.

Rules:
- **Presets** keep today's browser mapping to the `-browser` twin, and today's error when a browser job has no twin. Named loads and parameters need no twin.
- **Custom configs:**
  - are read with `config_load(custom_config_path(...))`;
  - on a browser step, keep today's `_runs_chromium` check.
- **Parameters** parse with `parse_parameters(executor, {key: str(value)})`, over every key except `executor`. A `LoadError` becomes a plan error for the step.
- **Auto resolution:**
  - an `AUTO` step with a sizing reader is sized for `reader.load`;
  - an `AUTO` step with no reader runs `DEFAULT_LOAD`;
  - when sizing fails, the warning ends with `"it runs default"`.
- **Shortfall warning:** an unsized writer step adds `written_rows_warning(...)` against its first reader to `plan.warnings`.
- **Browser cap:**
  - every browser step's peak is `peak_vus(...)` of its JSON, or `peak_vus({"scenarios": {"default": scenario(load.parameters)}})` for parameters;
  - it must stay at most `MAX_BROWSER_VUS` (4);
  - a sized browser step keeps its check at sizing time.
- **CLI flags** (`run()` calls `add_load_arguments(parser)`):
  - load flags set the last step's request;
  - they conflict with a `:<load>` suffix on that step and with `--spec` (`parser.error`).
- **Evidence:** `_step_evidence` writes `"request"` (the mode), `"load": load_evidence(step.load)`, and `"config": step.label()`, and drops `"shape"` and `"k6Config"`. Every other key stays.

- [ ] **Step 1: Write the failing tests**

```python
    def test_baseline_last_step_sizes_http_cart_without_writing_json(self) -> None:
        plan = plan_workflow([StepRequest("http-cart"), StepRequest("http-orders", BASELINE)], self.catalog)
        self.assertEqual(plan.errors, [])
        first = plan.steps[0]
        self.assertEqual((first.sizing.rows_needed, first.sizing.iterations), (120, 138))
        self.assertEqual(first.run_args()[:8], ["--executor", "shared-iterations", "--vus", "1", "--iterations", "138", "--max-duration", "300s"])

    def test_ramping_targets_are_sized(self) -> None:
        for parameters in ({"executor": "ramping-vus", "startVUs": "0", "stages": "30s:5,1m:5"},
                           {"executor": "ramping-arrival-rate", "stages": "1m:2", "preAllocatedVUs": "2"}):
            with self.subTest(executor=parameters["executor"]):
                plan = plan_workflow([StepRequest("http-cart"), StepRequest("http-orders", PARAMETERS, parameters=parameters)], self.catalog)
                self.assertEqual(plan.errors, [])
                self.assertIsNotNone(plan.steps[0].sizing)

    def test_sizing_off_baselines_warn_about_rows(self) -> None:
        plan = plan_workflow([StepRequest("browser-cart", BASELINE), StepRequest("http-orders", BASELINE)], self.catalog)
        self.assertTrue(any("10" in w and "120" in w for w in plan.warnings))

    def test_browser_quick_needs_no_browser_preset(self) -> None:
        plan = plan_workflow([StepRequest("browser-cart", QUICK), StepRequest("http-orders", QUICK)], self.catalog)
        self.assertEqual(plan.errors, [])
        self.assertEqual(plan.steps[0].run_args()[0], "--quick")

    def test_browser_parameters_over_the_cap_fail(self) -> None:
        plan = plan_workflow([StepRequest("browser-cart", PARAMETERS, parameters={"executor": "constant-vus", "vus": 5, "duration": "1m"}), StepRequest("http-orders", QUICK)], self.catalog)
        self.assertTrue(any("cap is 4" in e for e in plan.errors))

    def test_auto_step_with_nothing_to_size_runs_default(self) -> None: ...
    def test_load_flags_set_the_last_step(self) -> None: ...          # run(["http-cart", "http-orders", "--executor", "constant-vus", "--vus", "5", "--duration", "2m", "--plan"])
    def test_load_flags_conflict_with_a_last_step_suffix(self) -> None: ...  # SystemExit 2
    def test_preset_on_a_browser_step_uses_the_browser_twin(self) -> None: ...
```

Rewrite existing tests that assert `shape`, `config_path`, `k6Config`, or the
sized `.k6-config.json` file so they assert the new fields instead. Keep each
test's intent.

- [ ] **Step 2: Run them and watch them fail**

Run: `cd scripts && python3 -m unittest pg.tests.test_perf_workflow -v`

- [ ] **Step 3: Implement**

- [ ] **Step 4: Run the whole orchestrator suite**

Run: `pnpm pg:test`, then `ruff check scripts/pg && ruff format --check scripts/pg`.
Expected: PASS, except the GitHub form and k8s tests that Tasks 17 and 18
rewrite. List those failures in the commit body if any remain.

- [ ] **Step 5: Commit (Expresso)**

```bash
git add scripts/pg/perf_workflow.py scripts/pg/tests/
git commit -m "feat(perf): plan perf:workflow steps on loads and size from load parameters"
```

### Task 17: Kubernetes runtime

**Files:**
- Modify: `scripts/pg/k8s_perf.py` (`parse_run_args`, `resolve_preset`, `run_job`)
- Modify: `infra/k8s/perf/punch/kustomization.yaml`: under `punch-k6-options`, add `baseline-<job>.json=../../../../tests/performance/k6/options/baseline/<job>.json` for all nine jobs
- Modify: `infra/k8s/perf/punch/jobs/*.yaml`, nine files: the `config` argument's default `value` becomes `""`
- Test: `scripts/pg/tests/test_k8s_perf.py`, `scripts/pg/tests/test_k8s_jobs.py`

**Interfaces:**
- Produces: `resolve_k8s_load(parsed: argparse.Namespace, job: K6Job) -> Optional[str]`, which replaces `resolve_preset`. It returns the ConfigMap stem, or `None` when no load flag is given.
  - `--config <preset>`: the preset stem; it must exist directly beneath the options directory. `default`, `quick`, and `baseline` act like no flag, `--quick`, and `--baseline`.
  - `--baseline`: `baseline-<job>`. The job must declare `spec.k6.baseline`.
  - `--quick`: `5-iterations-browser` when `job.compose_service == "k6-browser"`, else `5-iterations`.
  - `--executor` or any value flag: `ValueError("load parameters are compose-only; on k8s use --config <preset>, --baseline, or --quick")`.

`parse_run_args` uses `add_load_arguments(parser)`. The `Config  :` line shows
the stem, or `default`.

- [ ] **Step 1: Write the failing tests**

```python
    def test_quick_maps_to_the_five_iteration_preset(self) -> None: ...      # http-cart -> "5-iterations"; browser-cart -> "5-iterations-browser"
    def test_baseline_maps_to_the_configmap_key(self) -> None: ...          # http-cart -> "baseline-http-cart"
    def test_parameters_are_compose_only(self) -> None: ...                 # --executor constant-vus ... -> ValueError naming compose-only
    def test_no_flag_sends_no_config_parameter(self) -> None: ...           # workflow_manifest(..., config=None) has no "config" entry

    def test_five_iteration_presets_equal_quick(self) -> None:
        for stem, browser in (("5-iterations", False), ("5-iterations-browser", True)):
            config = json.loads((PERF_OPTIONS_DIR / f"{stem}.json").read_text())
            self.assertEqual(config["scenarios"]["default"], scenario(QUICK, browser=browser))
```

The spec puts this preset-equals-quick pin in Punch. The preset files live in
Expresso, so the test does too.

In `test_k8s_jobs.py`:
- The ConfigMap test asserts every preset file and every `baseline-<job>.json` key.
- Each template's default `config` value is `""`.

- [ ] **Step 2: Run them and watch them fail; implement; run them and watch them pass**

Run: `cd scripts && python3 -m unittest pg.tests.test_k8s_perf pg.tests.test_k8s_jobs -v`

- [ ] **Step 3: Commit (Expresso)**

```bash
git add scripts/pg/k8s_perf.py infra/k8s/perf/punch scripts/pg/tests/test_k8s_perf.py scripts/pg/tests/test_k8s_jobs.py
git commit -m "feat(k8s): run --baseline and --quick on Argo and default templates to k6's default"
```

### Task 18: GitHub forms

**Files:**
- Modify: `scripts/pg/perf_forms.py`: drop the `workloads` block, `custom_workloads`, `workloads`, `parse_workload`, `CUSTOM_PREFIX`, and `CUSTOM_DIR`; `option_blocks` returns `jobs` and `workflows` only
- Modify: `scripts/pg/perf_dispatch.py`: `INPUTS = ("kind", "selection", "load")`, `LOADS = ("quick", "baseline")`, `normalize`, and the module docstring
- Modify: `scripts/pg/perf_spec.py`: remove `PRESET_LABELS` and `preset_name`, and update its callers in `perf_workflow.py` so messages name a preset by its file stem
- Modify: `.github/workflows/perf-job.yml`, `.github/workflows/perf-workflow.yml`, `.github/workflows/_perf-execute.yml`
- Test: `scripts/pg/tests/test_perf_github_workflows.py`, `test_perf_forms.py`, `test_perf_dispatch.py`

The form contract, from the spec's GitHub section:

| File | Inputs | `load` choice |
| --- | --- | --- |
| `perf-job.yml` | `job`, `load` | options `quick`, `baseline`; default `quick` |
| `perf-workflow.yml` | `workflow`, `load` | options `quick`, `baseline`; default `quick` |
| `_perf-execute.yml` | `kind`, `selection`, `load` (strings) | env `PERF_LOAD` replaces `PERF_WORKLOAD` and `PERF_SIZING` |

- **Run names:**
  - `perf-job: ${{ inputs.job }} (${{ inputs.load }}) by @${{ github.actor }}`
  - `perf-workflow: ${{ inputs.workflow }} (${{ inputs.load }}) by @${{ github.actor }}`
- **perf-job `load` description:** `Load: quick runs 5 iterations; baseline runs the job's own profile`.
- **perf-workflow `load` description:** `Load: quick runs 5 iterations on every step with no data sizing; baseline sizes each earlier step for the last step's baseline, then runs it`.
- **`normalize`:**
  - a job gives `[StepRequest(job, load)]`;
  - a workflow with `quick` gives `StepRequest(name, QUICK)` on every step;
  - a workflow with `baseline` gives `StepRequest(name)` (auto) on the earlier steps and `StepRequest(last, BASELINE)` on the last;
  - a `load` outside `LOADS` is an error naming both values.
- **`request.json`** records the three values.

- [ ] **Step 1: Rewrite the form tests first**

```python
    def test_the_job_form_has_a_job_and_a_load(self) -> None:
        inputs = self.form("perf-job.yml")["on"]["workflow_dispatch"]["inputs"]
        self.assertEqual(list(inputs), ["job", "load"])
        self.assertEqual((inputs["load"]["type"], inputs["load"]["options"], inputs["load"]["default"]), ("choice", ["quick", "baseline"], "quick"))

    def test_the_workflow_form_has_a_workflow_and_a_load(self) -> None:
        inputs = self.form("perf-workflow.yml")["on"]["workflow_dispatch"]["inputs"]
        self.assertEqual(list(inputs), ["workflow", "load"])

    def test_the_executor_takes_three_string_inputs(self) -> None:
        self.assertEqual(list(self.form("_perf-execute.yml")["on"]["workflow_call"]["inputs"]), ["kind", "selection", "load"])
```

In `test_perf_dispatch.py`, add:
- `test_workflow_quick_runs_quick_on_every_step`
- `test_workflow_baseline_sizes_earlier_steps_for_the_last_baseline`
- `test_unknown_load_is_rejected`

In `test_perf_forms.py`, assert that `option_blocks` has exactly `jobs` and
`workflows`. Use the existing helpers and names in those files; `self.form`
above stands for whatever loader they use.

- [ ] **Step 2: Run them and watch them fail**

Run: `cd scripts && python3 -m unittest pg.tests.test_perf_github_workflows pg.tests.test_perf_forms pg.tests.test_perf_dispatch -v`

- [ ] **Step 3: Implement, then regenerate the forms**

Run: `./dev perf:forms --write`, then `./dev perf:forms --check`.
Expected: `--check` passes. The workload marker block and its `BEGIN`/`END`
markers are gone from both forms.

- [ ] **Step 4: Run the whole orchestrator suite**

Run: `pnpm pg:test`, then `ruff check scripts/pg && ruff format --check scripts/pg`.
Expected: PASS.

- [ ] **Step 5: Commit (Expresso)**

```bash
git add scripts/pg .github/workflows
git commit -m "feat(perf): GitHub forms offer quick and baseline loads"
```

### Task 19: Documentation

**Files:**
- Modify: `docs/performance/orchestrator.md`, `tests/performance/k6/README.md`, `docs/cli-reference.md`, `docs/performance/k8s-runtime.md`, `docs/performance/validation.md`, `docs/architecture/punch-implementation.md`
- Modify: `docs/next-steps/load-profiles.md`

- [ ] **Step 1: Load the `technical-writing` and `reviewing-technical-prose` skills**

- [ ] **Step 2: Find every stale statement**

Run: `grep -rn -E "spec\.k6\.config|5-iterations|workload|data sizing|k6-config-|--config" docs tests/performance/k6/README.md CLAUDE.md`
Expected: a list of lines to review. Each line either still holds or gets
rewritten to the current behaviour:
- the three named loads;
- the flags;
- the baselines;
- the `quick` and `baseline` forms;
- `--baseline` and `--quick` on k8s.

Keep `CLAUDE.md`'s `./dev perf:http-purchase --config 1-iteration`; it still
holds. Never edit dated specs or plans; they are historical.

- [ ] **Step 3: Check the doc contract tests**

Run: `cd scripts && python3 -m unittest pg.tests.test_perf_ci_docs_contract -v`
Expected: PASS.

- [ ] **Step 4: Run the dash check on every changed document**

Run: `git diff --name-only -- '*.md' | xargs grep -n -E "—|–| -- "`
Expected: no output.

- [ ] **Step 5: Commit (Expresso)**

```bash
git add docs tests/performance/k6/README.md
git commit -m "docs(perf): describe named loads, load flags, and baselines"
```

### Task 20: Verification, baseline runs, push, and pointer bump

This task runs the spec's verification list end to end. Pushing is
outward-facing: ask the user before Step 6 and before Step 8.

- [ ] **Step 1: Start the stack and build the k6 images**

Run: `./dev up` and `docker compose -f infra/docker/compose.performance.yaml build k6 k6-browser`
Expected: both succeed.

- [ ] **Step 2: Compose checks (spec verification 3 to 7)**

Run each command, and check `reports/state/punch-run.json` or the summary JSON:
- `./dev perf:http-cart` runs 1 iteration; `--quick` runs 5; `--baseline` runs the baseline; `--config 5-iterations` runs 5.
- `./dev perf:browser-cart --quick` starts Chromium.
- Run `./dev perf:http-cart --produce carts --baseline` first, so `http-orders` has carts to read, then `./dev perf:http-orders --executor constant-arrival-rate --rate 1 --duration 30s --pre-allocated-vus 2`. The summary's `punchLoad.scenario` equals the request.
- These each fail before Docker: `./dev perf:http-cart --rate 2`, `./dev perf:http-cart --executor constant-vus`, and `./dev perf:http-cart --quick --baseline`.
- In Punch, `./bin/punch run smoke --quick` fails before Docker, naming `outputs.summary`. Temporarily delete the `...loadOptions()` line from `http-cart.ts`, rebuild the image, and run `./dev perf:http-cart --quick`. It fails with the mismatch. Restore the line and rebuild.

- [ ] **Step 3: Run every baseline once (spec "Baseline contract")**

For each of the nine jobs, run `./dev perf:<job> --baseline`, running its
producers first with `--produce`. A run that fails its thresholds for
capacity reasons gets one value lowered, both in its baseline JSON and in
Task 13's test table. Record each run's job, date, pass or fail, and any
change in the "Evidence" section of `docs/next-steps/load-profiles.md`.
Commit any baseline changes with the evidence.

- [ ] **Step 4: Workflow, menu, and k8s checks (spec verification 8 to 10 and 12)**

- `./dev perf:workflow http-cart http-orders:baseline --plan` sizes `http-cart` for 120 rows and 138 iterations, and writes no JSON.
- `./dev perf:workflow browser-cart:baseline http-orders:baseline --plan` warns about 10 carts against 120.
- The same plan with `--executor ramping-vus --start-vus 0 --stages 30s:5,1m:5` and with `--executor ramping-arrival-rate --stages 1m:2 --pre-allocated-vus 2` succeeds.
- The repository's menu launcher, `./bin/punch` at the repository root, builds and runs one load per executor. It saves one load as `custom/<name>.json`, and `./dev perf:<job> --config custom/<name>.json` runs it. Delete the saved file afterwards.
- `./dev k8s:up && ./dev k8s:perf:up`, then `./dev perf:http-purchase --runtime k8s --baseline` and `--quick`. Both pass.

- [ ] **Step 5: Full local gates (spec verification 13)**

Run:
- the Punch suite and both ruff gates;
- `pnpm pg:test` and both `scripts/pg` ruff gates;
- `cd tests/performance/k6 && npm run typecheck && npm test && npm run build`;
- `./dev perf:forms --check`.

Expected: all pass.

- [ ] **Step 6: Push Punch (ask the user first)**

In `vendor/punch`:
- merge `feat/load-profiles` into `main` with a merge commit, as earlier Punch features were;
- `git push origin main`;
- confirm that `git log origin/main -1` shows the merge commit.

- [ ] **Step 7: Bump the pointer**

```bash
git add vendor/punch
git commit -m "chore(punch): bump to load profiles"
```

- [ ] **Step 8: Push Expresso and run the forms on GitHub (ask the user first; spec verification 11)**

- Push `feat/load-profiles` and open a PR, then watch CI to green.
- From the branch, dispatch:
  - `perf-job` with `http-cart` at `quick` and at `baseline`;
  - `perf-workflow` with `http-cart -> http-orders` at `quick` and at `baseline`.
- Each run passes. Its `request.json` holds `kind`, `selection`, and `load`.
- Record the four run links in `docs/next-steps/load-profiles.md` and commit.
