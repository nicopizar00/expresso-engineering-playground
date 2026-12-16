# k6 scenario library

This folder owns the mini-commerce BFF scenarios, their TypeScript build
entries, repository Punch job YAML, and generated HTML/JSON reports. It uses
the pinned Punch submodule for shared report helpers and the generic job
runtime; Punch does not own Expresso's HTTP contracts.

## Run a job

Start the BFF, initialize Punch, install its pinned dependency, and build the
image separately:

```bash
git submodule update --init --recursive
python3 -m pip install -r vendor/punch/requirements.txt
./dev up
docker compose -f infra/docker/compose.performance.yaml build k6
./dev perf:http-purchase
```

`./dev perf:*` selects one YAML file in `jobs/`. Punch loads and validates
it, then issues one Compose run. It streams stdout and stderr independently to
the terminal and `reports/logs/`, while each scenario retains its existing
HTML/JSON summary output in `reports/`. Do not substitute a direct Compose
command in normal use; it is a debugging escape hatch, not the owned path.

Set a different target without changing a job:

```bash
BASE_URL=https://perf.example.test ./dev perf:http-purchase
```

The public demo has strict limits: read
[Load the demo with Punch](../../../docs/public-demo-setup.md#part-2-load-the-demo-with-punch)
before you aim a job at it.

## Load

Every run applies one load: an executor and its parameters. A job without a
load flag runs `default`: one iteration on one VU. Scenarios export `thresholds`,
`tags`, and `options`. The options spread `loadOptions()` and set
`summaryTrendStats: summaryTrendStatsFor(<channel>)`. The `handleSummary` metadata
includes `channel` and `percentile: percentileFor(<channel>)`.
Punch defines the loads, the flags, and the `PUNCH_LOAD*` variables (see the
[Punch load section](../../../vendor/punch/README.md#load) and
[ADR 0008](../../../vendor/punch/docs/decisions/0008-load-parameters.md)). Pick a
load for one run:

```bash
./dev perf:http-purchase                                # default: 1 VU, 1 iteration
./dev perf:http-purchase --quick                        # 1 VU shares 5 iterations
./dev perf:http-purchase --baseline                     # the job's own load
./dev perf:http-purchase --config 5-vu-5m               # preset name, options/5-vu-5m.json
./dev perf:http-purchase --config path/to/mine.json     # any k6 options JSON
./dev perf:http-purchase --executor constant-vus --vus 5 --duration 2m   # parameters
```

`--quick`, `--baseline`, `--config`, and `--executor` are mutually exclusive;
`--config default`, `--config quick`, and `--config baseline` are the named
loads. Each executor accepts only its own value flags; Punch rejects the rest
before Docker starts. `default`, `quick`, and `baseline` are reserved, so no
file in `options/` may carry those names.

Each job's `spec.k6.baseline` names its baseline, one JSON per job in
[`options/baseline/`](options/baseline/). The browser jobs' baselines run 2
VUs; the HTTP jobs' baselines run the shape in their own file.

| Preset                                                      | Scenario                                                 |
| ----------------------------------------------------------- | -------------------------------------------------------- |
| [`1-iteration`](options/1-iteration.json)                   | `shared-iterations`, 1 VU × 1 iteration                  |
| [`5-iterations`](options/5-iterations.json)                 | `shared-iterations`, 1 VU, 5 iterations                  |
| [`1-vu-5m`](options/1-vu-5m.json)                           | `constant-vus`, 1 VU for 5m                              |
| [`5-vu-5m`](options/5-vu-5m.json)                           | `constant-vus`, 5 VUs for 5m                             |
| [`1-iteration-browser`](options/1-iteration-browser.json)   | as `1-iteration`, plus `options.browser.type: chromium`  |
| [`5-iterations-browser`](options/5-iterations-browser.json) | as `5-iterations`, plus `options.browser.type: chromium` |

A preset or JSON load reaches k6 as `--config`: Punch bind-mounts the file
read-only at `/punch/k6-config.json`, so editing it needs no image rebuild. In
k6 a script's own `scenarios`/`vus`/`iterations`/`duration` would silently
override that file, which is why the scenarios export none. The BFF cart is
keyed by session (the `sid` cookie), and k6 gives each VU its own cookie jar,
so raising `vus` is safe: concurrent VUs land on distinct carts.

`./dev perf:*` stays non-interactive and never opens the picker. Punch's
interactive menu (`PYTHONPATH=vendor/punch/src python3 -m punch menu
tests/performance/k6/jobs`) is a separate entry point: after picking a
job and a `BASE_URL` target, it offers `Default`, `Quick check`, `Baseline`,
the `options/*.json` presets, and a step-by-step builder. A browser job needs a
`*-browser` preset when it picks one.

## Run the browser variant

`browser-purchase` mirrors `http-purchase`'s journey but drives the web
app's real UI with Chromium (`k6/browser`) instead of calling the BFF over
HTTP — same add-to-cart → http-orders → land-on-the-new-order path, exercised
through clicks and DOM reads. It targets the **web app** (`WEB_PORT`, 3000),
not the BFF (3001) that every other job targets, and it builds a
separate image (`infra/docker/k6-browser.Dockerfile`, service `k6-browser`)
layered on Grafana's official Chromium-bundled `grafana/k6:0.54.0-with-browser`
tag — the plain `k6` image stays bare:

```bash
./dev up web
docker compose -f infra/docker/compose.performance.yaml build k6-browser
./dev perf:browser-purchase
```

Each VU is a full Chromium instance, so its default load stays iteration-count
based (1 VU, 1 iteration) rather than a time-based soak, which would silently
multiply browser sessions. k6/browser requires `options.browser.type: chromium`
on the scenario. The named loads and load parameters add it; for a preset, pass
a `*-browser` one (e.g. `--config 1-iteration-browser`) or a JSON that sets it. Its report
still uses the shared HTML/JSON helpers, but no `k6/http` calls happen in a
browser test, so every `http_req_*` metric is absent — `checks` is the only
meaningful signal there, and it drives the real `passed` verdict (both the
HTML report's PASS/FAIL badge and the JSON summary's `passed` field read it
correctly via k6's threshold results). The two helpers default an _absent_
`http_req_failed` differently, though: the HTML report reads it as `0%`
(clean), but the JSON summary's own `errorRate` field reads it as `1` (looks
like 100% failure) — a pre-existing quirk in the shared report helper
(`vendor/punch/src/tests/support/report.ts`), not something specific to this
scenario. Read `passed`/`checkPassRate`, not `errorRate`, from the JSON
summary for this job.

## Data pipeline (produce / require)

Jobs hand data to each other through named datasets declared in each
job's `spec.data` (full contract: [`docs/performance/orchestrator.md`](../../../docs/performance/orchestrator.md#data-pipeline-specdata)):

```text
http-cart ─────────┐
browser-cart ─┴─carts──▶ http-orders ──┐
http-purchase ─────────────────────────────────┼─orders──▶ http-orders-status
browser-purchase ─────────────────────────┘
```

- A producer prints `[DATA <dataset>] <csv payload>` on stdout. Punch writes
  `data/<dataset>.csv` (gitignored, header row from the declared columns)
  **only** when the run opts in with `--produce <dataset>` (or
  `--produce all`), and publishes it atomically after a successful run. A
  zero-row run, a malformed row, or a failed process fails the job and
  keeps the previous file.
- A consumer fails before Docker when a required dataset is missing or has no
  rows, naming the jobs that produce it. Through `punch run` or the
  `punch` menu in a terminal, Punch first offers each optional dataset's source
  (built-in default or `data/<dataset>.csv`), then — for missing data — lists
  every producer with the `recommended: true` one preselected (`http-cart` for
  `carts`, `http-purchase` for `orders`), runs the picked one (`punch run`
  with `--produce`; the menu asks before writing, as for a direct pick), and
  tells you which job to re-run. `--no-input` and
  `--data <dataset>=default` are the non-interactive equivalents. Punch injects
  the container path as `DATA_<DATASET>_CSV`; `--data <dataset>=<path>` reads
  an alternate file under `data/`. After the run, an interactive terminal is
  asked whether to delete each consumed file; non-interactive runs keep it.

| Dataset  | Columns                | Producers                                          | Consumers            |
| -------- | ---------------------- | -------------------------------------------------- | -------------------- |
| `carts`  | `cartId,productId,sid` | `http-cart`, `browser-cart`                        | `http-orders`        |
| `orders` | `orderId`              | `http-orders`, `http-purchase`, `browser-purchase` | `http-orders-status` |

### Size a producer for a target

Every job here declares `spec.sizing`: a measured one-VU
`iterationSeconds`, `maxSeconds: 270` on producers, and `margin: 0.15` on targets. Instead of
picking producer options, size the producer for the run you plan next:

```bash
# menu: pick http-cart → "Size for a target job" → pick http-orders' preset
PYTHONPATH=vendor/punch/src python3 -m punch menu tests/performance/k6/jobs

# CLI: the load flags describe the target's load (default when none)
PYTHONPATH=vendor/punch/src python3 -m punch run \
  tests/performance/k6/jobs/http-cart.yaml --size-for http-orders \
  --config tests/performance/k6/options/5-vu-5m.json
```

Rows needed come from the target's load: any single-scenario load, whether
parameters, a named load, or a JSON. Punch prints the estimate (rows needed,
producer iterations with margin, producer VUs and time) and runs the producer
as `shared-iterations` load parameters with the sized VUs and iterations. It
writes the dataset, warns when fewer rows came out than the target needs, and
names the target run to do next. A load with more than one scenario is not
sized.

### http-cart / browser-cart → http-orders

`http-cart` mirrors `http-purchase`'s pre-checkout steps (browse → add to
cart → view cart) but stops before `POST /orders` and emits each reserved
cart as `[DATA carts] <cartId>,<productId>,<sid>`. `sid` is the session cookie
the BFF minted for that cart — the cart is looked up by session, not by
`cartId` alone (see `cart.service.ts`), so `http-orders` replays it via
`http.cookieJar().set(...)` before checkout. `http-orders` then completes
`POST /orders` per row and verifies the order and the visualizer feed.

```bash
./dev perf:http-cart --produce carts      # writes data/carts.csv
./dev perf:http-orders                       # consumes it
```

Both default to the `default` load (1 VU, 1 iteration); size `http-cart` for the `http-orders` load you plan. Each cart should be checked out
once, so a `http-orders` run that iterates past the pool size wraps around
and re-attempts already-placed carts (those checks fail, they don't crash).
Size `http-cart` for the `http-orders` config you plan to run (see above) —
that includes a `constant-vus` soak such as `5-vu-5m`.

`browser-cart` is the browser-driven twin: it drives the web app with
Chromium, stops before "Place Order", and emits
`[DATA carts] <cartId>,<productId>,<sid>` into the same dataset. `cartId` is
read from `CartCheckoutPanel.tsx`'s `data-cart-id` attribute and `productId`
from the add button's `data-product-id` (k6's browser module cannot intercept
responses), so its rows match `http-cart`'s columns.

```bash
./dev up web
docker compose -f infra/docker/compose.performance.yaml build k6-browser
./dev perf:browser-cart --produce carts
./dev perf:http-orders
```

### http-orders / http-purchase(-browser) → http-orders-status

An order is "served" at checkout and reports `hot` until
`ORDER_COOL_DOWN_SECONDS` (BFF default 300) have passed, then `cold`. Each
complete purchase job emits `[DATA orders] <orderId>` once it verified
the order (`browser-purchase` reads the id from the rendered orders
section). `http-orders-status` reads `GET /orders/:id/status` — a direct Postgres
read in the BFF — per row and checks the temperature:

- `EXPECT_TEMPERATURE=auto` (default): `hot` while k6's clock is before
  `coolsAt`, `cold` after; rows within ±2 s of `coolsAt` accept either.
- `EXPECT_TEMPERATURE=hot` / `cold`: a fixed expectation.

`ORDER_COOL_DOWN_SECONDS` is forwarded so the scenario can also check
`coolsAt - placedAt`; it must match the BFF's value. To exercise the hot →
cold flip without waiting five minutes, start the BFF with a short window
(60 s leaves room for Docker start-up; 20 s is too tight):

```bash
ORDER_COOL_DOWN_SECONDS=60 ./dev up
export ORDER_COOL_DOWN_SECONDS=60

./dev perf:http-cart --produce carts
./dev perf:http-orders --produce orders                 # or perf:http-purchase(-browser) --produce orders
EXPECT_TEMPERATURE=hot ./dev perf:http-orders-status
# ...wait past the 60 s window...
EXPECT_TEMPERATURE=cold ./dev perf:http-orders-status
```

It defaults to the `default` load; rows are reused round-robin
when the run iterates past the dataset size — the reads are idempotent.

### http-purchase-registered → http-auth-login → http-me-hot-status

Load-tests `GET /me/hot-status` with real login tokens.

```bash
./dev perf:http-purchase-registered --produce owned-orders   # orders for seeded demo users
./dev perf:http-auth-login --produce auth-tokens                  # log in their owners
./dev perf:http-me-hot-status                                    # poll with those tokens
```

- `http-purchase-registered` checks out anonymously with
  `orderFor: {type: "user", recipient}` for the seeded demo users
  (round-robin; `USERS=ana,ben` narrows) and emits `owned-orders`
  `[orderId, username, email]` for verified orders.
- `http-auth-login` declares `owned-orders` as **optional** (`spec.data.optional`). With
  the file present it logs in those owners; without it Punch prints
  `optional dataset "owned-orders" not present` and the scenario logs in the
  12 demo users. Password: `DEMO_PASSWORD` (default `espresso-demo`); it never
  enters a dataset. Emits `auth-tokens` `[username, authToken]`.
- `http-me-hot-status` requires `auth-tokens` and checks response shape only
  (`hotCount` may be 0 once orders cool). Any `--config` shape fits.
- Thresholds for all three: `http_req_failed` < 10%, checks > 90%,
  and the [HTTP latency percentile](#latency-percentiles) < 1000 ms (500 ms for http-me-hot-status).

### Run a workflow in one command

`./dev perf:workflow` runs the steps above in order, writes only the datasets a
later step reads, and sizes each writer for its reader by default. On GitHub,
the `perf-job` and `perf-workflow` GitHub workflows run single jobs and Punch workflows from
the Actions tab. Rules and evidence: [`orchestrator.md`](../../../docs/performance/orchestrator.md#workflows-perfworkflow).

```bash
./dev perf:workflow http-cart http-orders http-orders-status:1-iteration
./dev perf:workflow http-purchase-registered http-auth-login http-me-hot-status:1-vu-5m
./dev perf:workflow --plan browser-purchase http-orders-status:5-vu-5m   # rejected: 81 browser VUs
```

## Latency percentiles

HTTP jobs use p90 of `http_req_duration`. Browser jobs use p75 of
`browser_http_req_duration`. The channel constants live in
[`config/percentiles.ts`](config/percentiles.ts).

- `summaryTrendStatsFor` replaces k6's default statistics for every trend metric
  in the run. HTTP runs compute `avg`, `min`, `med`, `max`, and `p(90)`,
  omitting the default `p(95)`. Browser runs compute the same four base
  statistics and only `p(75)` as a percentile. If an environment or CLI
  `summaryTrendStats` override drops the channel percentile, the report shows
  `n/a`. [Percentile configuration](config/percentiles.ts)
- The HTTP latency thresholds use `trendStat(HTTP_PERCENTILE)` from the same
  configuration. Browser thresholds evaluate checks only. [Thresholds](config/thresholds.ts)
- Punch writes the percentile as `latencyPercentile` and its value in
  milliseconds as `latencyMs`. A missing value appears as `null` in JSON and
  `n/a` in text and HTML. [Punch report helper](../../../vendor/punch/src/tests/support/report.ts)
- The workflow's `Latency` column and the job runner format the summary fields
  through `format_latency`, which also reads `p90Ms` from saved summaries.
  [Workflow](../../../scripts/pg/perf_workflow.py)
  [Job runner](../../../scripts/pg/k6runner.py)
  [Latency formatter](../../../scripts/pg/latency.py)
- The Load dashboard's “Latency: k6 vs BFF” panel plots k6 HTTP, k6 browser,
  and BFF latency. The Load and Health dashboards use the HTTP percentile for
  BFF latency. The contract test checks dashboard queries and labels against the
  channel constants. [Load dashboard](../../../infra/observability/grafana/dashboards/expresso-load.json)
  [Health dashboard](../../../infra/observability/grafana/dashboards/expresso-health.json)
  [Contract test](../../../scripts/pg/tests/test_latency_percentiles_contract.py)

To change a channel percentile, edit its constant in `config/percentiles.ts`.
Run `pnpm pg:test` and `(cd tests/performance/k6 && node --test tests/*.test.mjs)`
from the repository root. Update the queries and labels named by the contract
test and rerun both suites. If Punch's own examples should follow the change,
update [Punch's percentile constants](../../../vendor/punch/src/tests/support/percentiles.ts)
in the Punch repository.

## Telemetry

Both Compose runners export metrics to the local collector. The values below come from `infra/docker/compose.performance.yaml`.

| Key                              | Compose value                |
| -------------------------------- | ---------------------------- |
| `K6_OUT`                         | `experimental-opentelemetry` |
| `K6_OTEL_GRPC_EXPORTER_ENDPOINT` | `host.docker.internal:4317`  |
| `K6_OTEL_GRPC_EXPORTER_INSECURE` | `true`                       |
| `K6_OTEL_SERVICE_NAME`           | `k6`                         |
| `K6_OTEL_METRIC_PREFIX`          | `k6_`                        |

`scripts/k6-wrapper.sh` tags every `run` with `punch_job` (script basename) and `punch_run_id` (UTC `yyyymmddTHHMMSSZ`, a hyphen, and six hostname characters). These labels identify runs in the [Load tests dashboard](../../../docs/architecture/observability.md#grafana).

If the collector is down, the job keeps its normal exit status and logs “can't shutdown OpenTelemetry metric provider”.

## Reports and current-run evidence

The report volume has this stable layout:

```text
reports/
  <id>-report.html / <id>-summary.json         # scenario HTML/JSON output
  logs/k6-<id>.log                             # selected job stdout/stderr
  workflow/                                       # ./dev perf:workflow evidence (workflow.json, summary.md)
  dispatch/                                    # GitHub run record (request.json, spec.json, dispatch.json, summary.md)
```

Inspect or remove those generated files with:

```bash
./dev perf:open-report
./dev perf:clean
```

Existing dataset, HTML, or JSON files are **not current-run evidence**: a file
may predate the selected job. Use the Punch execution result and its
matching stdout/stderr log as the current-run evidence record; the result
identifies the selected job and reports its exit/pass state and the row
count of any dataset it wrote.

The current mappings are:

| TypeScript build entry                                           | YAML job                             |
| ---------------------------------------------------------------- | ------------------------------------ |
| `scenarios/browser-cart/browser-cart.ts`                         | `jobs/browser-cart.yaml`             |
| `scenarios/browser-purchase/browser-purchase.ts`                 | `jobs/browser-purchase.yaml`         |
| `scenarios/http-auth-login/http-auth-login.ts`                   | `jobs/http-auth-login.yaml`          |
| `scenarios/http-cart/http-cart.ts`                               | `jobs/http-cart.yaml`                |
| `scenarios/http-me-hot-status/http-me-hot-status.ts`             | `jobs/http-me-hot-status.yaml`       |
| `scenarios/http-orders/http-orders.ts`                           | `jobs/http-orders.yaml`              |
| `scenarios/http-orders-status/http-orders-status.ts`             | `jobs/http-orders-status.yaml`       |
| `scenarios/http-purchase/http-purchase.ts`                       | `jobs/http-purchase.yaml`            |
| `scenarios/http-purchase-registered/http-purchase-registered.ts` | `jobs/http-purchase-registered.yaml` |

`http-purchase` is the one full load/perf job: it mimics the web app
exactly (catalog list → add to cart → cart view → checkout → verify order →
verify visualizer feed), with no `GET /products/:id` hop since the
web catalog grid never calls it. `http-cart` and `http-orders` split that
same journey into a pair — reserve, then checkout — passing reserved cart ids
between them as the `carts` dataset; see "Data pipeline" above.

## Add a scenario

Add the scenario source, add one TypeScript build entry, then add exactly one
matching `jobs/<name>.yaml`. The job supplies the Compose file,
service, container script, optional baseline (`spec.k6.baseline`), permitted
environment, and optional `spec.data`
(`produces` with columns and targets, and/or `requires`); do not put an
additional script-path branch in `scripts/pg/perf.py`. Punch owns the whole
data lifecycle — opt-in, preflight, path injection, delete prompt — so a new
`perf.py` function stays a one-line pass-through to `run_k6`.

Set `summaryTrendStats: summaryTrendStatsFor(<channel>)` alongside the
`loadOptions()` spread in `options`. Pass `channel` and
`percentile: percentileFor(<channel>)` in the `handleSummary` metadata.
The [scenario contract test](../../../scripts/pg/tests/test_latency_percentiles_contract.py)
checks these channel settings.

Update the relevant command/docs and run `pnpm pg:test`. Build explicitly and
execute the job locally before relying on CI. Keep thresholds named in
`config/thresholds.ts` and retain the existing report shape.

## Host k6 debugging escape hatch

For a local experiment, bundle first and use a host k6 binary against the
compiled output. This bypasses the repository YAML job and is therefore
not the supported or CI path:

```bash
cd tests/performance/k6 && npm ci && npm run build
BASE_URL=http://localhost:3001 PUNCH_LOAD=config k6 run --config options/5-iterations.json \
  dist/http-purchase/http-purchase.js
```
