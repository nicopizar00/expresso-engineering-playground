# Performance validation

Rules for capturing, comparing, and preserving evidence from k6 runs.

This document defines **what counts as evidence** for a perf-affecting
change, **where it lives**, and **how it is reviewed**. The orchestration
design itself is in [`orchestrator.md`](orchestrator.md).

## When validation evidence is required

| Change                                                                  | Required evidence                                              |
| ----------------------------------------------------------------------- | -------------------------------------------------------------- |
| New k6 scenario                                                         | Local run output of the new scenario, summary file.            |
| Threshold change                                                        | Before/after summary diff for the affected scenario.           |
| Hot BFF endpoint change (any endpoint exercised by smoke or read-heavy) | Smoke + the affected scenario summary.                         |
| Compose perf wiring change                                              | Smoke run + confirmation `./dev doctor` is green.              |
| Orchestrator change (`scripts/pg/perf.py`)                              | `pnpm pg:test` + a real smoke run.                             |
| Pure scenario refactor (no behaviour change)                            | Smoke + the refactored scenario summary; diff must be a no-op. |

## Where evidence lives

- **Summary JSON**: `tests/performance/k6/reports/<scenario>-summary.json`.
  Filename is stable per scenario so prior runs can be diffed.
- **Reports directory**: gitignored except `.gitkeep`. Evidence is local;
  the PR description quotes the relevant numbers.
- **PR description**: includes the metric values that the change was meant
  to affect or guard against. Example:

  > http-purchase after change: `http_req_duration p(90) = 38.1ms` (threshold 1000ms),
  > `http_req_failed = 0%`. Summary at
  > `tests/performance/k6/reports/http-purchase-summary.json`.

- **Workflows**: `./dev perf:workflow` writes its evidence record to
  `tests/performance/k6/reports/workflow/workflow.json`, with each step's log and
  k6 summary copied beside it.
- **CI**: the `perf-smoke` job runs one `http-purchase` iteration
  (`./dev perf:http-purchase --config 1-iteration`) and the workflow
  `./dev perf:workflow http-cart http-orders http-orders-status:1-iteration`;
  the thresholds of every run fail the job. Gating any other scenario is an explicit, owner-approved follow-up, so
  for everything else local evidence is the gate.

## What "good" evidence looks like

A good evidence block contains, at minimum:

- The scenario name and exit code.
- Total requests, error rate.
- The channel's latency percentile and value from `latencyPercentile` and `latencyMs` in the summary. See [Latency percentiles](../../tests/performance/k6/README.md#latency-percentiles).
- Threshold pass/fail state.
- The summary file path.
- For threshold or hot-endpoint changes, the **previous** values too.

Example, suitable to paste into a PR description:

```
Scenario: http-purchase
Exit:     0
Requests: 612
Errors:   0%
Latency:  p90 38 ms
Thresholds: all passed
```

(The scenario's own `handleSummary` writes the report/summary files — the
orchestrator itself prints no "Summary:" line for any job. Note the
summary path separately, e.g.
`tests/performance/k6/reports/http-purchase-summary.json`.)

## Diffing across runs

Use `jq` for ad-hoc comparison. The orchestrator does not write a diff
report; that's intentional — comparison stays explicit.

```bash
jq '{latencyPercentile, latencyMs, errorRate}' \
  tests/performance/k6/reports/http-purchase-summary.json
```

Block the change if latency rises more than 20% with no scenario change,
compared with a baseline at the same channel percentile. If the baseline uses a
different percentile, run a fresh baseline at the current channel percentile
before comparing.

## Reviewing evidence

Review the evidence against the bounds above and the scenario's declared
thresholds. For a substantial performance change, get an independent read
of the scenarios and thresholds before merging.

## Boundaries

- **No production targets.** Validation runs against the local BFF or a
  deliberately reachable BASE_URL the owner has approved. No production
  hostnames, IPs, or credentials in committed scenarios.
- **No personal data.** Fixtures use the seeded, fictional products and
  customer names only.
- **No silent skips.** If evidence couldn't be captured (Docker down,
  network blocked), state it explicitly in the PR and label the change
  `needs-follow-up`.

## Related

- [`orchestrator.md`](orchestrator.md) — design and invariants.
- [`../../tests/performance/k6/README.md`](../../tests/performance/k6/README.md) —
  scenario library.
