# Grafana across the stack design

## Status

Approved 2026-12-13 after one read-only design review. The owner chose embedded Grafana dashboards (approach A), asked to keep the
Demo Mode scenario picker in a new home, chose BFF-only logs over OTLP, and
kept today's 6-hour metric retention. Lines marked "(designer's call)" were
settled during review without the owner.

## Outcome

Grafana, Prometheus, Tempo, and Loki start with every `./dev up`, and the
services that carry load send telemetry to them. The web app's Performance
and API tabs go away. Two tabs replace them, Health and Load tests, each an
embedded Grafana dashboard served through a same-origin `/grafana` proxy in
the web app. The Demo Mode scenario picker moves into the Demo Mode banner.

## Why

The owner asked to wire Grafana into the whole stack and to retire the
Performance and API tabs, which add no value, in favor of Grafana views that
show real data.

- The Performance tab is fully simulated. Its own header says it "does not
  represent live telemetry, real Grafana data, or actual k6 execution
  results" (`apps/web/src/components/sections/PerformanceSection.tsx`).
- The API tab (`apps/web/src/components/sections/DevSection.tsx`, 1104
  lines) holds endpoint try-it cards, a static readiness list, a list of
  "planned" performance items, and the Demo Mode scenario picker. Only the
  picker has no other home.
- A default `./dev up` starts the collector, and the BFF sends it traces, but
  Tempo, Prometheus, and Grafana start only for the `obs` and `full` targets
  (`scripts/pg/up.py:47`), so without them the traces are dropped
  (`infra/observability/otel-collector-config.yaml:7`).
- The one dashboard, `BFF Overview`
  (`infra/observability/grafana/dashboards/bff-overview.json`), queries
  `http_server_request_duration_seconds_*` for the BFF, but
  `apps/bff/src/common/telemetry.ts` configures a trace exporter only, so
  those panels stay empty.
- Punch jobs run the compose services `k6` and `k6-browser`
  (`tests/performance/k6/jobs/*.yaml`, `spec.service`), which export no
  metrics. Only the manual `k6-otel` service in
  `infra/docker/compose.performance.yaml` sends k6 metrics to the collector.
- Logs go to the collector's `debug` exporter (stdout). There is no Loki.

## Goals

- Every `./dev up` target starts Tempo, Prometheus, Loki, Grafana, and a
  Postgres exporter alongside the core services.
- The Health tab shows BFF traffic (request rate, 5xx share, p95 per route),
  Postgres connections, recent traces with drill-down, and error logs,
  without running a load test.
- The Load tests tab shows every local Punch job run (http and browser)
  while it runs and for 6 hours afterwards, filterable by job and run: VUs,
  iterations per second,
  check pass rate, k6 p95 next to BFF p95 on one time axis, and errors.
- The Demo Mode scenarios (Happy Path, Loading State, Empty State, API
  Error, Cart Filled, Checkout Fail) stay reachable from the Demo Mode
  banner on desktop and mobile.
- `./dev smoke` proves Grafana is up, its data sources answer, and BFF and
  Postgres signals arrive.

## Non-goals

- Instrumenting the web app (Next.js) or the visualizer for traces or
  metrics.
- Collecting logs from any container other than the BFF (owner's choice).
  No Docker socket mount.
- Viewing GitHub-runner perf runs in Grafana after the runner is gone. Their
  report artifacts stay as they are.
- Retention beyond today's 6 hours for metrics.
- Alerting rules.
- Grafana Cloud or any remote backend.
- Changing Punch itself (`vendor/punch/`). The k6 output wiring lives in
  this repository's compose file and `scripts/k6-wrapper.sh`, which are
  automation glue.
- Rebuilding Grafana panels as native React components (approach B).
- A lean `./dev up` variant for CI (designer's call; see Costs and risks).

## Anti-goals

- A tab that shows empty panels on a fresh stack without saying why. A panel
  with no traffic says "no traffic"; an error panel with no errors says "no
  errors".
- Simulated or mock data anywhere in the new tabs.
- A stack that fails to start, or a Punch job that fails, because an
  observability service is slow or absent.
- Credentials or session ids from any log reaching Loki.

## Approaches

| Option | What it is | Trade-off | Ruling |
|---|---|---|---|
| A | Provisioned Grafana dashboards embedded in kiosk mode through a same-origin `/grafana` rewrite | Little new code and real Grafana features (drill-down, Explore links); Grafana's look sits inside the app | Chosen by the owner |
| B | Native React panels in the app's style, querying Prometheus, Tempo, and Loki through the web proxy | Matches the app's design; rebuilds charting, query, and trace views by hand | Rejected: cost far above value |
| C | Link-out cards that open Grafana in a new tab | Cheapest; leaves the app with two near-empty tabs | Rejected: adds no value in the app |

## Design

### Stack

- `scripts/pg/up.py` starts services by name, not only by profile
  (`_extra_services`, `scripts/pg/up.py:47`). The observability services
  (`tempo`, `prometheus`, `loki`, `grafana`, `postgres-exporter`) join every
  target's service list, and their `profiles: [obs]` entries are removed from
  `infra/docker/compose.yaml`. `obs` stays a valid target that means the same
  as `core`. `down`, `reset`, `restart`, and `up --fresh` drop the `obs`
  profile in the same change (`scripts/pg/down.py:10`, `scripts/pg/up.py:89`).
- Readiness (designer's call): `up` keeps waiting on `postgres`,
  `otel-collector`, and `bff` exactly as today. It then starts the
  observability services in a separate `up -d --wait` call with a timeout;
  failure there prints a degraded warning and `up` still exits 0. `./dev
  smoke` checks them strictly.
- `loki`: Grafana Loki 3.x pinned, single binary, TSDB schema v13, filesystem
  storage on a named volume, compactor enabled with `delete_request_store`,
  OTLP ingestion with structured metadata on. Retention is 24 hours, the
  shortest the 24-hour TSDB index period allows; Prometheus keeps its
  existing 6 hours (`--storage.tsdb.retention.time=6h`).
- `postgres-exporter` (`prometheuscommunity/postgres-exporter`, pinned)
  builds its `DATA_SOURCE_NAME` from the same `POSTGRES_*` values the `bff`
  uses (`infra/docker/compose.yaml:45`). Prometheus scrapes it on `:9187`.
- Grafana serves from a sub-path with the web origin as its canonical URL:
  `GF_SERVER_ROOT_URL=http://localhost:${WEB_PORT}/grafana/`,
  `GF_SERVER_SERVE_FROM_SUB_PATH=true`, `GF_SECURITY_ALLOW_EMBEDDING=true`.
  Anonymous viewer access stays on. Direct access stays on port 3030 at
  `/grafana/`. `./dev open` prints the new URL (`scripts/pg/open_cmd.py:33`).
- Port binding (designer's call): Grafana, Prometheus, Loki, and Tempo bind
  their host ports to `127.0.0.1`, so anonymous Grafana is not reachable
  from the network. The web port keeps its current binding.
- The BFF does not depend on any observability service being healthy. The
  collector keeps its retrying exporters.

### Signals

| Source | Signal | Path |
|---|---|---|
| BFF | Traces (exists) | OTel SDK, OTLP HTTP, collector, Tempo |
| BFF | Metrics (new) | OTel SDK `PeriodicExportingMetricReader` with an OTLP HTTP metric exporter on `/v1/metrics`. `OTEL_SEMCONV_STABILITY_OPT_IN=http` is set so the HTTP instrumentation emits `http.server.request.duration` (seconds), which the collector exports as `http_server_request_duration_seconds_{bucket,count,sum}` with `http_route` and `http_response_status_code` labels |
| BFF | Logs (new) | A Nest `LoggerService` that keeps writing to stdout and also emits each record through the OTel logs SDK (OTLP HTTP, `/v1/logs`), carrying the active span's trace id when there is one. Before emitting, it replaces every `session=<id>` value with the first 8 hex characters of the id's SHA-256, in both outputs, because `cart.service.ts:91` and `:147` log the raw `sid` cookie value (designer's call). The collector's logs pipeline exports to Loki's native OTLP endpoint (`otlphttp` to `/otlp`) instead of `debug`. Grafana's Tempo data source gets trace-to-logs links to `loki` |
| Postgres | Metrics (new) | `postgres-exporter`, Prometheus scrape |
| k6, k6-browser | Metrics (new) | `K6_OUT=experimental-opentelemetry`, `K6_OTEL_GRPC_EXPORTER_ENDPOINT=host.docker.internal:4317`, `K6_OTEL_GRPC_EXPORTER_INSECURE=true`, through the services' existing host gateway (`infra/docker/compose.performance.yaml:63`), so they need no stack network. k6 metrics arrive as `k6_*` (the existing dashboard queries `k6_http_req_duration_milliseconds_bucket` and `k6_vus`) |

- The `k6-otel` service is removed; `k6` and `k6-browser` make it a
  duplicate.
- Job and run labels: `scripts/k6-wrapper.sh` adds `--tag punch_job=<job>`
  and `--tag punch_run_id=<id>` to every run, from values the wrapper already
  resolves or receives (designer's call). The Load tests dashboard filters
  on these two labels. Neither `scenario` nor the fixed `service_name` names
  a Punch job (`vendor/punch/src/punch/execution.py:73`).
- Series cardinality: dashboards never group by `url` or `name`.
- The BFF's own idle traffic is the compose healthcheck, which calls
  `/health` every 5 s (`infra/docker/compose.yaml:59`). Health labels that
  route as a probe and does not count it as business traffic.

### Dashboards

Two provisioned dashboards with fixed UIDs under
`infra/observability/grafana/dashboards/`. `BFF Overview` is replaced, not
kept beside them. Every panel, variable, and link names its data source by
UID: `prometheus` and `tempo` (existing,
`infra/observability/grafana/provisioning/datasources/datasources.yaml`) and
a new `loki`.

```
Health (uid expresso-health)            Load tests (uid expresso-load)
+----------+----------+---------+       +----------+----------+----------+
| req/s    | 5xx %    | p95 ms  |       | VUs      | iter/s   | checks % |
+----------+----------+---------+       +----------+----------+----------+
| latency per route (BFF)       |       | k6 p95 vs BFF p95, one axis    |
+---------------+---------------+       +--------------------------------+
| Postgres conn | recent traces |       | errors by job                  |
+---------------+---------------+       +--------------------------------+
| error logs (Loki)             |
+-------------------------------+
```

- Load tests has `punch_job` and `punch_run_id` variables. HTTP jobs report
  `k6_http_req_duration_*`; browser jobs report
  `k6_browser_http_req_duration_*`. The p95 panel shows both, in
  milliseconds, with the BFF p95 converted from seconds.
- The BFF p95 line is matched to a run by time window only; it cannot tell
  two concurrent runs apart.
- The builder defines the checks and errors denominators and how a short
  run (one export interval) is shown without `rate()` undercounting.

### Web app

- `SectionId` becomes `"catalog" | "orders" | "health" | "load"`
  (`apps/web/src/components/system/SectionProvider.tsx`). Old values
  `performance` and `dev` resolve to Catalog by the existing
  unrecognized-value rule; the URL keeps the old value until the next
  section change.
- `apps/web/app/page.tsx` drops its `PerformanceSection` and `DevSection`
  imports, branches, and the `onOpenPerformance` callback, and renders the
  two new sections.
- Nav labels: Health and Load tests
  (`apps/web/src/components/system/AppShell.tsx`).
- `apps/web/next.config.mjs` adds `/grafana/:path*` to
  `${GRAFANA_INTERNAL_URL}/grafana/:path*`. `GRAFANA_INTERNAL_URL` is wired
  like `BFF_INTERNAL_URL`: Dockerfile build argument
  (`apps/web/Dockerfile:48`), Compose build args and dev-stage runtime value
  (`infra/docker/compose.yaml:77`, `:85`), and a host-port default
  (`http://localhost:3030`).
- Each tab renders one iframe:
  `/grafana/d/<uid>?kiosk&refresh=10s&theme=<app theme>`.
- Before rendering, the tab checks `/grafana/api/health` and the dashboard
  UID. On failure it shows an empty state that says Grafana is not
  reachable and names `./dev up`. A Vercel deployment (`apps/web/vercel.json`)
  has no Grafana and always shows this state.
- Deleted: `PerformanceSection.tsx`, `DevSection.tsx`,
  `apps/web/src/components/performance/`, `apps/web/src/lib/performance/`,
  and the manual UAT catalog
  `apps/web/tests/uat/performance-playground.spec.ts`.
- Demo Mode: the banner in `AppShell.tsx` gains a scenario select, shown
  only while Demo Mode is on. It reads and writes the scenario through the
  existing `getMockScenario` and `setMockScenario`
  (`apps/web/src/lib/api/expresso-api.ts`) and revalidates SWR with
  `globalMutate` on change, as `DevSection.tsx:181` does today, so the new
  state renders at once. The banner is already visible on mobile; the mobile
  menu keeps only its on/off toggle.

### Verification

- `./dev smoke` adds: Grafana `/grafana/api/health` on its port; the same
  path through the web app when web runs; both dashboard UIDs resolve; a
  query against each of the three data sources succeeds; Prometheus has
  `http_server_request_duration_seconds_count` for `service_name="bff"`
  after smoke's own traffic; `pg_up` is 1; Loki is ready and holds a BFF
  log line from smoke's cart traffic whose `session=` value is the 8-character
  hash, not smoke's own `sid`.
- Vitest covers the section ids and the Demo Mode scenario select.
- Playwright e2e specs that drive the retired tabs move to the banner and
  the two iframes, and API-card cases are removed:
  `tests/e2e/tests/demo-scenarios.spec.ts`,
  `catalog-copy-and-controls.spec.ts`, `stage-narrow-layout.spec.ts`,
  `visual-integrity.spec.ts`, `frontend-certification.spec.ts`, and
  `tests/e2e/TEST_PLAN.md`.
- k6 export, run once each for `http-purchase` and `browser-purchase` with
  the quick load: k6 series with the run's `punch_run_id` appear in
  Prometheus (poll until the next scrape; do not rerun jobs with side
  effects).
- k6 without a collector: with `otel-collector` stopped, both jobs still
  finish with the exit code they would have had. If k6 fails at start
  without a collector, the wrapper enables the output only when the
  collector answers.

### Documents to update

`docs/architecture/observability.md`, `docs/architecture/containers.md`,
`docs/architecture/web-entry-point.md`, `docs/cli-reference.md`,
`docs/reference/configuration.md`, `docs/next-steps/observability-grafana.md`
(the metrics reader and BFF logs items close),
`docs/project-state/current-system.md`, `infra/observability/README.md`,
`apps/web/README.md`, `tests/performance/k6/README.md` (the `k6-otel`
service), and the CLAUDE.md command block. Dated UAT runs and older specs
stay as history.

## Costs and risks

- About five more containers on every `./dev up`, locally and in CI.
  `ci.yml` starts the stack only for its perf smoke job; `_perf-execute.yml`
  starts it and then builds k6 or Chromium on the same runner, so the
  observability services compete with the load generator for CPU and
  memory. The first change measures both workflows' start time and
  leaves a lean variant out until the numbers ask for one.
- k6's OpenTelemetry output is experimental in the pinned k6 0.54 images; it
  exports every 10 seconds, so a one-iteration run may lose its last batch.
  Metric names may change on a k6 bump.
- Grafana Live: Next.js 14.2 forwards WebSocket upgrades through rewrites,
  so Live can work through `/grafana` once `GF_SERVER_ROOT_URL` is the web
  origin. It is not required; panels refresh on their interval.
- Embedding with anonymous viewer access is safe only while Grafana is
  reachable from the local machine alone, which the loopback binding
  ensures for direct access. Through the web app, Grafana is as reachable as
  the web app itself.

## Owner decisions from review

| Question | Options | Ruling |
|---|---|---|
| Log scope | Every container's stdout through Grafana Alloy and the Docker socket; or BFF logs only over OTLP | BFF only over OTLP. No Docker socket, trace-to-log links, and the k6 scenarios' `[DATA auth-tokens]` stdout lines never reach Loki |
| Run history | 6 hours; 7 days; 7 days plus GitHub Prometheus snapshots | 6 hours, today's retention |

## Left to the builder

- Exact panel queries, thresholds, and colors.
- The checks and errors denominators and the short-run display.
- Grafana Live on or off, after one manual check of the WebSocket through
  `/grafana`.
- Behavior when `BASE_URL` targets a remote environment: k6 still exports to
  the local collector if one answers; the BFF overlay then shows the local
  BFF and is labeled as such.
