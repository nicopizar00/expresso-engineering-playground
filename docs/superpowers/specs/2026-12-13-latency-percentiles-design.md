# Load test latency percentiles design

## Status

Approved 2026-12-13 after one read-only design review.
The owner asked for one percentile per channel (p90 for HTTP, p75 for
browser), applied everywhere including `vendor/punch`, documented, and easy
to change later. The owner chose a repository constants file as the single
knob. Lines marked "(designer's call)" were settled during review without
the owner.

## Outcome

Every load test reports and gates one latency percentile for its channel:
p90 for HTTP jobs and p75 for browser jobs. The two numbers live in one
file. Scenarios, thresholds, the Punch summary and HTML report, the
workflow report, the Grafana dashboards, and the validation rules all
follow it, and contract tests fail when any of them disagrees.

## Why

Percentiles are mixed today:

- HTTP thresholds use `p(95)` in two sets (`purchaseFlowThresholds`,
  `orderStatusThresholds`) and `p(90)` in three
  (`tests/performance/k6/config/thresholds.ts:9`, `:17`, `:32`, `:39`, `:45`).
- Punch's summary JSON records a fixed `p90Ms`
  (`vendor/punch/src/tests/support/report.ts`, `buildSummaryJson`), also for
  browser runs. Its HTML report shows p90 and computes p95
  (`report.ts:105`, `:170`).
- `vendor/punch/src/punch/execution.py:312`, `scripts/pg/k6runner.py:68`,
  and `scripts/pg/perf_workflow.py` (step table and GitHub summary) print
  `p90Ms`.
- The Grafana dashboards plot p95 (`infra/observability/grafana/dashboards/`).
- `docs/performance/validation.md` asks for p50/p95/p99 evidence and blocks
  a change when p95 rises more than 20%.
- k6 computes its default trend stats (avg, min, med, max, p(90), p(95)) for
  every run.

## Goals

- HTTP jobs compute, report, and gate p90; browser jobs compute and report p75.
- One edit changes a channel's percentile; tests name every other place
  that must follow.
- Punch no longer hard-codes a percentile, in JSON or HTML.
- A missing percentile reads as missing, never as zero.
- Readers accept reports written before the change.
- One documentation section owns the rule and the change procedure.

## Non-goals

- New browser thresholds. Browser jobs keep their checks-only gate.
- Changing threshold limits (milliseconds) or error and check rates.
- Per-job percentiles.
- Rewriting dated records (`docs/next-steps/load-profiles.md`,
  `docs/next-steps/sizing-duration-targets.md` measurements, old Punch
  plans, committed sample reports).

## Anti-goals

- A percentile literal outside the constants file in scenario, threshold,
  or report code.
- A summary field or HTML row whose label states a percentile the run did
  not use.
- A missing value shown as `0 ms`.

## Approaches

| Option | What it is | Trade-off | Ruling |
|---|---|---|---|
| A | `tests/performance/k6/config/percentiles.ts` holds `HTTP_PERCENTILE` and `BROWSER_PERCENTILE`; scenarios, thresholds, and report metadata import it; Punch reports whatever percentile the metadata declares | One edit per channel; dashboards cannot import TypeScript, so a contract test guards them | Chosen by the owner |
| B | Each Punch job YAML declares its percentile (`spec.k6.percentile`) and Punch passes it to the scenario | Per-job control; nine YAML edits for a channel change; a Punch spec change | Rejected by the owner |

## Design

### The knob

`tests/performance/k6/config/percentiles.ts`:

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

### Scenarios and thresholds

- Each scenario sets `summaryTrendStats: summaryTrendStatsFor(<channel>)`
  at the top level of its exported `options`, beside the spread of
  `loadOptions(...)` (designer's call). k6 0.54 merges options field by
  field with precedence JSON config < script < environment < CLI
  ([config.go](https://github.com/grafana/k6/blob/v0.54.0/cmd/config.go#L175-L210)),
  so the Punch `--config` JSON keeps supplying `scenarios` and browser
  settings while the script owns the stats. An environment or CLI override
  of `summaryTrendStats` still wins; the report handles that (below).
- `thresholds.ts` builds every `http_req_duration` expression from
  `trendStat(HTTP_PERCENTILE)`. Two sets change from p95 to p90 at the same
  millisecond limit: `purchaseFlowThresholds` (`< 1000`) and
  `orderStatusThresholds` (`< 500`). This loosens those two gates by the gap
  between p95 and p90 in the run's distribution. k6 evaluates a threshold's
  percentile whether or not it appears in `summaryTrendStats`
  ([thresholds.go](https://github.com/grafana/k6/blob/v0.54.0/metrics/thresholds.go#L175-L188)).
- `ReportMeta` gains `channel: Channel` and `percentile: number`; each
  scenario's `handleSummary` passes them from the constants file.

### Punch (`vendor/punch`)

- `requestMetrics` selects the `http_` or `browser_http_` prefix from
  `meta.channel` instead of guessing from which metrics exist (designer's
  call), so a mixed run reports the declared channel.
- `buildSummaryJson` writes `latencyPercentile` (the number) and
  `latencyMs` (the trend's `p(<percentile>)` value, or `null` when the
  trend or the key is missing) instead of `p90Ms` (designer's call).
  `passed` keeps its current logic; a `null` latency never feeds it.
- `buildHtml` shows one "p<N> response time" row from the same fields and
  prints "n/a" for `null`; the separate p95 computation goes away.
- `execution.py` prints `p<N> duration: <ms> ms`, or `n/a`.
- Readers accept both formats indefinitely (designer's call): new fields
  first; otherwise an old `p90Ms` is shown as p90.
- Punch's own example tests (`src/tests/smoke.ts`, `catalog-gate.ts`,
  `order-journey.ts`, `bff-checkout-journey.ts`, and
  `browser-smoke.ts.example`, whose LCP threshold uses p95) follow the same
  rule through a Punch-local constants file, since Punch is a separate
  repository (designer's call).
- Punch tests: `tests/test_workflow.py` gains new-format and old-format
  fixtures and asserts the printed latency; the TypeScript report helpers
  gain a test runnable from Punch's `package.json`.
- The Punch change is a separate commit in its own repository, pushed to
  its remote before this repository moves its submodule pointer.

### This repository's readers

- `scripts/pg/perf_workflow.py` replaces `p90Ms` in `METRIC_KEYS` and its
  table with a "Latency" column rendered as `p90 123 ms` or `n/a`; the
  GitHub step summary (`scripts/pg/perf_dispatch.py`) uses the same column.
  Saved `workflow.json` files in the old format still render.
- `scripts/pg/k6runner.py` prints `p<N> duration`.
- `tests/performance/k6/tests/summary-output.test.mjs` covers HTTP, browser,
  a missing key, and an environment override; `scripts/pg/tests/test_perf_workflow.py`
  covers new and old formats.

### Dashboards

- Load tests: one panel, three series: "k6 HTTP p90", "k6 browser p75",
  "BFF p90" (legend format names the percentile).
- Health: BFF p90 in the stat and the per-route chart.
- BFF seconds-to-milliseconds conversion and the existing route filters stay.

### Contract tests

- `scripts/pg/tests/test_latency_percentiles_contract.py` (stdlib: `pathlib`,
  anchored `re`, `json`, `Decimal`) reads the two constants from
  `percentiles.ts` (exactly one declaration each, integers 1 to 99) and
  asserts:
  - the five dashboard queries, found by dashboard UID and panel `id`, use
    `HTTP_PERCENTILE / 100` for k6 HTTP and BFF series and
    `BROWSER_PERCENTILE / 100` for the k6 browser series;
  - each Load tests legend format and the Health latency titles contain
    the matching `p<N>` token;
  - no scenario, threshold, or Punch report file contains a `p(NN)` literal.
- The two existing tests that assume p95 change with it:
  `scripts/pg/tests/test_perf_ci_docs_contract.py:125` (threshold regex)
  and `scripts/pg/tests/test_grafana_dashboards.py:76` (panel lookup by p95
  title), keeping their millisecond and unit assertions.

### Documentation

- `tests/performance/k6/README.md` gains a "Latency percentiles" section,
  the one home for the rule: the knob, what reads it, and the change
  procedure (edit `percentiles.ts`, run `pnpm pg:test`, fix what the
  contract test names, update Punch's constant if Punch's examples should
  follow). Its existing p90 text at `:268` changes to link there.
- `docs/performance/validation.md` asks for the channel percentile from the
  summary's `latencyPercentile` and `latencyMs` fields instead of raw
  p50/p95/p99, and blocks a change when the channel percentile rises more
  than 20% against a baseline of the same percentile; a baseline taken at
  another percentile is not comparable and needs a fresh run (designer's
  call).
- `docs/performance/orchestrator.md:333`, `:348`,
  `docs/architecture/observability.md`, and Punch's docs replace their p90
  or p95 wording with a link to the section.

## Costs and risks

- Punch's summary format changes; an external reader that expects `p90Ms`
  breaks. This repository's and Punch's readers accept both.
- `purchaseFlowThresholds` and `orderStatusThresholds` loosen by the run's
  p95 to p90 gap; a run that failed at p95 may pass at p90.
- An environment or CLI `summaryTrendStats` override that drops the channel
  percentile yields `null` latency, shown as "n/a".

## Left to the builder

- The exact helper names beyond those above.
- How the TypeScript report test is wired into Punch's `package.json`.
