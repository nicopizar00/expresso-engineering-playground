# Latency percentiles implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Every load test reports and gates one latency percentile per channel (HTTP p90, browser p75), driven by one constants file, with Punch, readers, dashboards, and docs following it.

**Architecture:** `tests/performance/k6/config/percentiles.ts` is the knob. Scenarios pass `channel` and `percentile` in their report metadata; Punch's report helpers (`vendor/punch/src/tests/support/report.ts`) turn them into `latencyPercentile` and `latencyMs`. Python readers format whichever percentile a summary carries and still read old `p90Ms` summaries. A stdlib contract test ties dashboards, thresholds, and scenarios to the constants.

**Tech Stack:** k6 0.54 TypeScript scenarios bundled by esbuild, Node `node:test`, Python `unittest` (`pnpm pg:test`, Punch's own suite), Grafana dashboard JSON.

**Spec:** `docs/superpowers/specs/2026-12-13-latency-percentiles-design.md`

## Global Constraints

- `HTTP_PERCENTILE = 90`, `BROWSER_PERCENTILE = 75`; no other `p(NN)` literal in scenario, threshold, or report code.
- Summary fields: `latencyPercentile: number`, `latencyMs: number | null`; `p90Ms` is no longer written but is still read.
- A missing percentile value is `null` in JSON and `n/a` in text and HTML; never `0`.
- Threshold millisecond limits, error rates, and check rates do not change.
- Browser jobs keep checks-only thresholds.
- `vendor/punch` is a separate repository: its change is its own commit there, pushed to its remote before this repository moves the submodule pointer.
- `scripts/pg/` stays standard-library-only and passes CI's pinned `uvx ruff@0.7.4 check scripts/pg` and `uvx ruff@0.7.4 format --check scripts/pg`.
- Docs: `technical-writing` rules (no em or en dashes, no ` -- `, sentence-case headings, current behavior only); dated records under `docs/superpowers`, `docs/uat`, `docs/archive`, `docs/next-steps/load-profiles.md` and `docs/next-steps/sizing-duration-targets.md` measurements, and old Punch plans stay untouched.
- No AI attribution in commits or docs. Implementers never run git; the controller commits.

## Review Focus

1. An HTTP job whose `--config` JSON or environment sets its own `summaryTrendStats` without `p(90)`: summary shows `latencyMs: null` and the console prints `p90 duration: n/a`, run status unchanged. Test in Task 1 (report) and Task 2 (env override case).
2. A browser run that also emitted `http_req_duration` (mixed traffic): reports the browser channel's p75, not the HTTP trend. Test in Task 1.
3. A saved `workflow.json` or summary written before the change (`p90Ms` only): every reader shows `p90 <value> ms`. Tests in Task 1 (Punch printer) and Task 3.
4. A browser run with zero requests (no `browser_http_req_duration` samples): `n/a`, no exception. Test in Task 1.
5. Someone changes `BROWSER_PERCENTILE` to 80 and forgets the dashboard: `pnpm pg:test` fails naming the panel. Test in Task 4.

---

### Task 1: Punch reports the declared percentile

**Files:**
- Create: `vendor/punch/src/tests/support/percentiles.ts`, `vendor/punch/src/tests/support/report.test.mjs`
- Modify: `vendor/punch/src/tests/support/report.ts`, `vendor/punch/src/tests/{smoke,catalog-gate,order-journey,bff-checkout-journey}.ts`, `vendor/punch/src/tests/browser-smoke.ts.example`, `vendor/punch/src/punch/execution.py`, `vendor/punch/package.json` (script `test:report`), Punch's Python tests that cover `print_metrics`/workflow output (`vendor/punch/tests/test_execution.py`, `vendor/punch/tests/test_workflow.py`), `vendor/punch/README.md` (one "Summary fields" note listing `latencyPercentile` and `latencyMs`)

**Interfaces:**
- Produces: `type Channel = "http" | "browser"`; `ReportMeta` gains required `channel: Channel` and `percentile: number`; `SummaryJson` drops `p90Ms`, adds `latencyPercentile: number` and `latencyMs: number | null`; Punch-local `percentiles.ts` exports `HTTP_PERCENTILE`, `BROWSER_PERCENTILE`, `percentileFor(channel)`, `trendStat(p)`, `summaryTrendStatsFor(channel)` (same shapes as the repository file in Task 2); Python `latency_text(summary: Mapping[str, Any]) -> str` in `execution.py`.

- [ ] **Step 1: Write the failing tests**

`report.test.mjs` (node:test, bundling `report.ts` with esbuild like `tests/performance/k6/tests/summary-output.test.mjs` does):
```js
test("http channel reports its declared percentile", ...)        // meta {channel:"http", percentile:90}, http_req_duration values {"p(90)": 106.98} -> latencyPercentile 90, latencyMs 106.98
test("browser channel reads browser_http_* even when http_* exists", ...) // both trends present, meta browser/75, browser "p(75)": 50 -> latencyMs 50
test("a missing percentile key is null, not zero", ...)            // meta http/90, values {avg: 9} -> latencyMs null; html contains "<td>p90 response time</td><td>n/a</td>"
test("a browser run with no request samples is null", ...)          // no duration trends -> latencyMs null, no throw
test("html shows one row named after the percentile", ...)          // meta browser/75 -> html matches /p75 response time/ and not /p90|p95/
test("p90Ms is no longer written", ...)                             // !("p90Ms" in json)
```
Python (`vendor/punch/tests/test_execution.py`):
```python
latency_text({"latencyPercentile": 90, "latencyMs": 12.34}) == "p90 duration: 12.3 ms"
latency_text({"latencyPercentile": 75, "latencyMs": None}) == "p75 duration: n/a"
latency_text({"p90Ms": 5}) == "p90 duration: 5.0 ms"        # old summaries
latency_text({}) == "latency: n/a"
```
`test_workflow.py`: keep the old-format fixture at `:582` and add a new-format one; assert the printed latency line for both.

- [ ] **Step 2: Run to verify they fail**

Run: `cd vendor/punch && npm run test:report` and Punch's Python suite as its CI runs it (`vendor/punch/.github/workflows/k6.yml`).
Expected: FAIL (no `latencyPercentile`, no `latency_text`).

- [ ] **Step 3: Implement**

- `requestMetrics(metrics, channel)` picks `http_` or `browser_http_` from `channel`, never from metric presence.
- `buildSummaryJson` reads `duration?.[`p(${meta.percentile})`]`; non-number or missing -> `null`. `passed` logic unchanged and never reads latency.
- `buildHtml` replaces the p90/p95 pair with one `p<N> response time` row from the same value, `n/a` for `null`.
- `execution.py` prints `f"  {latency_text(summary)}\n"`; `latency_text` prefers the new pair, falls back to `p90Ms` as p90, else `latency: n/a`; one decimal.
- Punch examples import Punch's `percentiles.ts`: HTTP thresholds `` `${trendStat(HTTP_PERCENTILE)}<2000` ``, `summaryTrendStats: summaryTrendStatsFor(...)`, metadata `channel`/`percentile`; the browser example's LCP threshold uses `trendStat(BROWSER_PERCENTILE)`.
- `package.json`: `"test:report": "node --test src/tests/support/report.test.mjs"`.

- [ ] **Step 4: Run tests**

Run: `cd vendor/punch && npm run test:report && npm run build` and Punch's Python suite.
Expected: PASS; build bundles all four examples.

- [ ] **Step 5 [controller]: Commit in the Punch repository (do not push yet)**

```bash
git -C vendor/punch add -A src package.json README.md tests
git -C vendor/punch commit -m "feat(report): report the percentile each run declares"
```

---

### Task 2: Scenarios and thresholds read the knob

**Files:**
- Create: `tests/performance/k6/config/percentiles.ts`, `scripts/pg/tests/test_latency_percentiles_contract.py`
- Modify: `tests/performance/k6/config/thresholds.ts`, the nine `tests/performance/k6/scenarios/*/*.ts`, `tests/performance/k6/support/report.ts` (only if its re-export or `buildSummaryOutputs` needs the new meta), `tests/performance/k6/tests/summary-output.test.mjs`

**Interfaces:**
- Consumes: Task 1 `ReportMeta.channel/percentile`, `SummaryJson.latencyPercentile/latencyMs`.
- Produces: `tests/performance/k6/config/percentiles.ts` with exactly
```ts
export const HTTP_PERCENTILE = 90;
export const BROWSER_PERCENTILE = 75;
export type Channel = "http" | "browser";
export const percentileFor = (channel: Channel) =>
  channel === "http" ? HTTP_PERCENTILE : BROWSER_PERCENTILE;
export const trendStat = (p: number) => `p(${p})`;
export const summaryTrendStatsFor = (channel: Channel) =>
  ["avg", "min", "med", "max", trendStat(percentileFor(channel))];
```

- [ ] **Step 1: Write the failing tests**

`test_latency_percentiles_contract.py` (stdlib; this task's part):
```python
def test_constants_declared_once(self): ...      # one `export const HTTP_PERCENTILE = <int>` and one BROWSER, both in 1..99
def test_no_percentile_literals(self): ...        # no r"p\(\d+\)" in thresholds.ts or any scenario .ts
def test_each_scenario_declares_its_channel(self): ...
    # for each tests/performance/k6/jobs/*.yaml: channel = "browser" if spec.compose.service == "k6-browser" else "http"
    # (read the service with a line regex); the job's script dir's .ts contains
    # f'summaryTrendStatsFor("{channel}")' and f'channel: "{channel}"' and f'percentileFor("{channel}")'
def test_http_thresholds_use_the_http_percentile(self): ...  # every http_req_duration entry in thresholds.ts uses trendStat(HTTP_PERCENTILE)
```
`summary-output.test.mjs`: replace `p90Ms` assertions with the new fields; add an "environment override drops the channel percentile" case (`options.summaryTrendStats` without `p(90)`, values without `p(90)`) expecting `latencyMs === null`.

- [ ] **Step 2: Run to verify they fail**

Run: `. .cache/punch-venv/bin/activate && pnpm pg:test` and `pnpm --dir tests/performance/k6 test`.
Expected: FAIL.

- [ ] **Step 3: Implement**

- `thresholds.ts`: every `http_req_duration` expression is `` `${trendStat(HTTP_PERCENTILE)}<LIMIT` `` with today's limits (1000, 500, 1000, 1000, 500); browser sets unchanged.
- Each scenario: `options = { ...loadOptions(...), summaryTrendStats: summaryTrendStatsFor(<channel>), thresholds: ... }`; its `handleSummary` meta adds `channel: "<channel>"` and `percentile: percentileFor("<channel>")`. Channel = `browser` for `browser-cart`, `browser-purchase`; `http` for the other seven.

- [ ] **Step 4: Run tests**

Run: `pnpm --dir tests/performance/k6 test && pnpm typecheck && . .cache/punch-venv/bin/activate && pnpm pg:test`
Expected: PASS.

- [ ] **Step 5 [controller]: Commit** `feat(perf): read latency percentiles from one constants file`

---

### Task 3: Readers show any percentile and old reports

**Files:**
- Create: `scripts/pg/latency.py`, `scripts/pg/tests/test_latency.py`
- Modify: `scripts/pg/perf_workflow.py` (`METRIC_KEYS`, `_step_row` latency cell, table header), `scripts/pg/k6runner.py`, `scripts/pg/tests/test_perf_workflow.py`

**Interfaces:**
- Produces: `latency_of(summary: Mapping[str, Any]) -> Optional[Tuple[int, Optional[float]]]` (new pair; else `(90, p90Ms)`; else `None`); `format_latency(summary: Mapping[str, Any]) -> str` returning `"p90 123 ms"`, `"p75 n/a"`, or `"n/a"`.

- [ ] **Step 1: Write the failing tests**

```python
format_latency({"latencyPercentile": 90, "latencyMs": 123.4}) == "p90 123 ms"
format_latency({"latencyPercentile": 75, "latencyMs": None}) == "p75 n/a"
format_latency({"p90Ms": 50.2}) == "p90 50 ms"
format_latency({}) == "n/a"
```
`test_perf_workflow.py`: the markdown header contains `| Latency |` and not `| p90 |`; a step built from a new summary renders `p75 812 ms`; a step loaded from an old saved `workflow.json` with `p90Ms` renders `p90 ...`.

- [ ] **Step 2: Run to verify they fail** — `pnpm pg:test`, Expected: FAIL.

- [ ] **Step 3: Implement**

`METRIC_KEYS` carries `latencyPercentile`, `latencyMs`, and `p90Ms` (so old summaries keep theirs); the latency cell uses `format_latency` and keeps the existing "metric not emitted" handling; header "Latency". `k6runner.py` prints `info(f"latency      : {format_latency(summary)}")`.

- [ ] **Step 4: Run tests** — `pnpm pg:test`, Expected: PASS.

- [ ] **Step 5 [controller]: Commit** `feat(pg): show each run's latency percentile`

---

### Task 4: Dashboards follow the knob

**Files:**
- Modify: `infra/observability/grafana/dashboards/expresso-load.json` (panel `id` 4), `infra/observability/grafana/dashboards/expresso-health.json` (the BFF p95 stat and the per-route chart), `scripts/pg/tests/test_latency_percentiles_contract.py` (dashboard part), `scripts/pg/tests/test_grafana_dashboards.py:76`, `scripts/pg/tests/test_perf_ci_docs_contract.py:125`

- [ ] **Step 1: Write the failing tests**

Contract (dashboard part), reading the constants as in Task 2 and using `Decimal`:
```python
def test_load_latency_panel_quantiles(self): ...   # expresso-load panel id 4: k6_http_* expr quantile == HTTP/100, k6_browser_* == BROWSER/100, BFF == HTTP/100
def test_load_latency_legends(self): ...           # legendFormat "k6 HTTP p90", "k6 browser p75", "BFF p90" (built from the constants)
def test_health_bff_quantiles_and_titles(self): ... # the two Health BFF latency panels (by id) use HTTP/100 and their titles contain f"p{HTTP}"
```
`test_grafana_dashboards.py:76`: look up the Load latency panel by `id` 4, keep its `ms` unit and `1000 *` BFF assertions. `test_perf_ci_docs_contract.py:125`: read the `purchaseFlowThresholds` limit from the template expression (`` <(\d+)` ``) instead of `"p\(95\)<(\d+)"`.

- [ ] **Step 2: Run to verify they fail** — `pnpm pg:test`, Expected: FAIL.

- [ ] **Step 3: Implement**

Load panel 4: title "Latency: k6 vs BFF"; quantiles 0.9 / 0.75 / 0.9; legends "k6 HTTP p90", "k6 browser p75", "BFF p90"; description names the rule and links nothing. Health: quantile 0.9, titles "BFF p90 latency" and "BFF p90 latency by route". Filters and units unchanged.

- [ ] **Step 4: Run tests** — `pnpm pg:test`, Expected: PASS.

- [ ] **Step 5 [controller]: Live check and commit**

`docker compose --env-file .env -f infra/docker/compose.yaml restart grafana`, then confirm both dashboards load (`/grafana/api/dashboards/uid/expresso-load` 200) and the Load panel legend reads `k6 HTTP p90`. Commit `feat(obs): plot the channel latency percentiles`.

---

### Task 5: Documentation

**Files:**
- Modify: `tests/performance/k6/README.md` (new "Latency percentiles" section; existing p90 text near `:268` links to it), `docs/performance/validation.md` (`:29`, `:48`, `:60`, `:75`, `:82`), `docs/performance/orchestrator.md` (`:333`, `:348`), `docs/architecture/observability.md` (dashboard latency wording)

- [ ] **Step 1: Load `technical-writing`** and write the README section: the rule (HTTP p90, browser p75), the knob path, what reads it (scenarios, thresholds, Punch report metadata, readers, dashboards via the contract test), and the change procedure (edit `percentiles.ts`; run `pnpm pg:test` and `pnpm --dir tests/performance/k6 test`; fix what the contract test names; update `vendor/punch/src/tests/support/percentiles.ts` if Punch's examples should follow).
- [ ] **Step 2:** `validation.md`: evidence uses the summary's `latencyPercentile` and `latencyMs`; the `jq` example reads them; the example sentence quotes `http_req_duration p(90)` with the `purchaseFlowThresholds` limit; the blocking rule is "the channel percentile rises more than 20% against a baseline at the same percentile; a baseline at another percentile needs a fresh run".
- [ ] **Step 3:** `orchestrator.md` and `observability.md` replace p90/p95 wording with a link to the README section.
- [ ] **Step 4: Verify** — `pnpm pg:test` (docs contract tests) and `git diff | grep '^+' | grep -P '\x{2014}|\x{2013}| -- '` prints nothing.
- [ ] **Step 5 [controller]: Commit** `docs: document the per-channel latency percentiles`

---

### Task 6 [controller]: Punch push, pointer bump, live verification

- [ ] **Step 1:** `git -C vendor/punch push origin main`; confirm `git -C vendor/punch log origin/main -1` is the Task 1 commit.
- [ ] **Step 2:** `git add vendor/punch && git commit -m "chore: bump Punch to report the declared latency percentile"`.
- [ ] **Step 3:** `docker compose -f infra/docker/compose.performance.yaml build k6 k6-browser`; `./dev up full`; `./dev perf:http-purchase --quick` and `./dev perf:browser-purchase --quick`. Expected: console prints `p90 duration: <n> ms` and `p75 duration: <n> ms`; `tests/performance/k6/reports/http-purchase-summary.json` has `latencyPercentile: 90` and a number; the browser summary has `75`; the HTML reports show one `p90`/`p75` row.
- [ ] **Step 4:** `./dev perf:workflow http-cart:quick http-orders:quick` prints the Latency column.
- [ ] **Step 5:** Full gates: `pnpm build && pnpm test && pnpm typecheck && pnpm lint && pnpm format --force && pnpm pg:test`, `uvx ruff@0.7.4 check scripts/pg && uvx ruff@0.7.4 format --check scripts/pg`; push the branch and watch PR #25's checks.
