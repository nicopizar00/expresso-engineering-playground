# Grafana across the stack implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Every `./dev up` starts Tempo, Prometheus, Loki, Grafana, and a Postgres exporter; the BFF, Postgres, and every Punch job send real signals; the web app's Performance and API tabs become embedded Grafana dashboards (Health, Load tests); the Demo Mode scenario picker moves into the Demo Mode banner.

**Architecture:** Compose services lose the `obs` profile and `scripts/pg/up.py` starts them after the core in a non-fatal call. The BFF OTel SDK gains a metric reader and an OTLP log pipeline behind a redacting Nest logger; the collector ships logs to Loki. The k6 images export OTLP metrics, tagged per job and run by `scripts/k6-wrapper.sh`. The web app proxies `/grafana` to Grafana (served from a sub-path) and renders kiosk iframes of two provisioned dashboards.

**Tech Stack:** Docker Compose, OTel Collector contrib 0.110.0, Grafana 11.3.0, Prometheus 2.55.0, Tempo 2.6.0, Loki 3.3.2, postgres-exporter v0.16.0, NestJS + `@opentelemetry/*` 0.218.x / 2.7.x, k6 0.54 `experimental-opentelemetry`, Next.js 14.2, Vitest, Python `unittest` (`pnpm pg:test`), Playwright e2e.

**Spec:** `docs/superpowers/specs/2026-12-13-grafana-stack-design.md`

## Global Constraints

- No AI attribution in commits, PR text, or docs (CLAUDE.md). English for committed content.
- Docs: load the `technical-writing` skill; no em dashes, en dashes, or ` -- `; sentence-case headings.
- Pinned images: `grafana/grafana:11.3.0`, `prom/prometheus:v2.55.0`, `grafana/tempo:2.6.0`, `grafana/loki:3.3.2`, `prometheuscommunity/postgres-exporter:v0.16.0`.
- Data source UIDs are exactly `prometheus`, `tempo`, `loki`. Dashboard UIDs are exactly `expresso-health`, `expresso-load`.
- Observability host ports bind to `127.0.0.1`. Postgres exporter has no host port.
- Prometheus retention stays `6h`. Loki retention is `24h`.
- BFF env: `OTEL_SEMCONV_STABILITY_OPT_IN=http`, `OTEL_EXPORTER_OTLP_ENDPOINT=http://otel-collector:4318` (unchanged, never moved to `.env`).
- k6 env: `K6_OUT=experimental-opentelemetry`, `K6_OTEL_GRPC_EXPORTER_ENDPOINT=host.docker.internal:4317`, `K6_OTEL_GRPC_EXPORTER_INSECURE=true`, `K6_OTEL_SERVICE_NAME=k6`.
- Grafana env: `GF_SERVER_ROOT_URL=http://localhost:${WEB_PORT:-3000}/grafana/`, `GF_SERVER_SERVE_FROM_SUB_PATH=true`, `GF_SECURITY_ALLOW_EMBEDDING=true`, `GF_LIVE_ALLOWED_ORIGINS=http://localhost:${WEB_PORT:-3000}`; anonymous Viewer stays on.
- `scripts/pg/` stays standard-library-only.
- Punch (`vendor/punch/`) is not modified.
- Execution split: Codex edits files and runs offline tests; the controller runs anything needing network, Docker, git, ports, or a browser (dependency installs, `./dev`, Playwright, commits). Steps marked **[controller]** are the controller's.

## Review Focus

1. Observability service fails to start (image pull error, port 3030 taken): `./dev up` must still exit 0 with the BFF up and print a degraded warning. Test in Task 1.
2. A Punch job runs while `otel-collector` is down: the job must finish with the exit code it would have had. Test in Task 3 (controller run, wrapper fallback if needed).
3. A BFF log line carries a raw `sid`: neither stdout nor Loki may hold it. Tests in Task 2 (unit) and Task 5 (smoke against live Loki).
4. Grafana unreachable while the web app runs (`./dev up web` with Grafana crashed, or a Vercel build): Health and Load tests show the "not reachable" state, never a broken iframe. Test in Task 6.
5. Old bookmarks `/?tab=performance` and `/?tab=dev`: land on Catalog without an error. Test in Task 6.

---

### Task 1: Observability services start with every target

**Files:**
- Modify: `infra/docker/compose.yaml` (tempo, prometheus, grafana blocks; add `loki`, `postgres-exporter`; volume `loki-data`)
- Create: `infra/observability/loki.yaml`
- Modify: `infra/observability/prometheus.yaml`, `infra/observability/otel-collector-config.yaml`, `infra/observability/grafana/provisioning/datasources/datasources.yaml`
- Modify: `scripts/pg/up.py`, `scripts/pg/down.py`, `scripts/pg/open_cmd.py`, `scripts/pg/paths.py`, and `scripts/pg/status.py` if it lists obs services
- Test: `scripts/pg/tests/test_up_observability.py`

**Interfaces:**
- Produces: `up.OBSERVABILITY_SERVICES: tuple[str, ...] = ("tempo", "prometheus", "loki", "grafana", "postgres-exporter")`; `up._start_observability() -> bool`; `paths.LOKI_PORT: int` (env `LOKI_PORT`, default 3100); `down._ALL_PROFILES == ["web", "viz", "admin"]`.
- Produces for later tasks: Grafana at `http://localhost:3030/grafana/`, Loki at `http://localhost:3100`, Prometheus scrapes `postgres-exporter:9187`, collector logs pipeline exports to `otlphttp/loki`.

- [ ] **Step 1: Write the failing tests** in `scripts/pg/tests/test_up_observability.py`

```python
class ObservabilityTargetsTests(unittest.TestCase):
    def test_no_target_requests_the_obs_profile(self):
        for target in up.VALID_TARGETS:
            self.assertNotIn("obs", up._profiles_for(target))

    def test_obs_target_equals_core(self):
        self.assertEqual(up._profiles_for("obs"), up._profiles_for("core"))
        self.assertEqual(up._extra_services("obs"), up._extra_services("core"))

    def test_extra_services_never_include_observability(self):
        for target in up.VALID_TARGETS:
            self.assertFalse(set(up._extra_services(target)) & set(up.OBSERVABILITY_SERVICES))

    def test_down_drops_obs_profile(self):
        self.assertEqual(down._ALL_PROFILES, ["web", "viz", "admin"])

class StartObservabilityTests(unittest.TestCase):
    def test_starts_all_services_in_one_bounded_wait(self):
        with mock.patch.object(compose, "run", return_value=0) as run, mock.patch("builtins.print"):
            self.assertTrue(up._start_observability())
        args = run.call_args.args[0]
        self.assertEqual(args[:2], ["up", "-d"])
        self.assertIn("--wait", args)
        self.assertIn("--wait-timeout", args)
        self.assertEqual(args[-5:], list(up.OBSERVABILITY_SERVICES))
        self.assertIs(run.call_args.kwargs["check"], False)

    def test_failure_warns_and_returns_false(self):
        with mock.patch.object(compose, "run", return_value=1), mock.patch.object(up, "warn") as warn, mock.patch("builtins.print"):
            self.assertFalse(up._start_observability())
        warn.assert_called()

class ComposeContractTests(unittest.TestCase):
    # Parse infra/docker/compose.yaml with a minimal line scan (stdlib only):
    def test_observability_services_have_no_profile(self): ...
        # for each name in OBSERVABILITY_SERVICES: the service block exists and has no `profiles:` key
    def test_observability_ports_bind_loopback(self): ...
        # tempo, prometheus, loki, grafana port strings start with "127.0.0.1:"
    def test_grafana_healthcheck_uses_sub_path(self): ...
        # grafana healthcheck URL contains "/grafana/api/health"
```

- [ ] **Step 2: Run to verify they fail**

Run: `pnpm pg:test` (in the activated punch venv)
Expected: FAIL, `AttributeError: module 'pg.up' has no attribute 'OBSERVABILITY_SERVICES'` and contract failures.

- [ ] **Step 3: Implement**

- `up.py`: add `OBSERVABILITY_SERVICES`; remove every `obs` branch from `_profiles_for` and `_extra_services`; replace the four `profiles=["web", "viz", "admin", "obs"]` lists with `["web", "viz", "admin"]`; add `_start_observability() -> bool` that runs `compose.run(["up", "-d", "--wait", "--wait-timeout", "120", *OBSERVABILITY_SERVICES], check=False)`, returns `rc == 0`, and on failure calls `warn("Observability services did not become healthy; the app stack is up. Run ./dev status, then ./dev up again.")`; call it in `run()` after the BFF step and print `Grafana is running on http://localhost:{GRAFANA_PORT}/grafana/` only on success. Remove the old `"grafana" in extra` print.
- `down.py`: `_ALL_PROFILES = ["web", "viz", "admin"]`.
- `paths.py`: `LOKI_PORT = _port("LOKI_PORT", 3100)`.
- `open_cmd.py`: Grafana line `http://localhost:{GRAFANA_PORT}/grafana/` and add Loki; drop every "(needs 'up obs' or 'up full')" note for observability lines.
- `compose.yaml`: remove `profiles: [obs]` from tempo, prometheus, grafana; prefix their host ports with `127.0.0.1:`; grafana env per Global Constraints, healthcheck `http://127.0.0.1:3000/grafana/api/health`, `depends_on` adds `loki`. Add `loki` (`grafana/loki:3.3.2`, `-config.file=/etc/loki/loki.yaml`, volume `loki-data:/loki`, port `127.0.0.1:${LOKI_PORT:-3100}:3100`, healthcheck `wget -qO- http://127.0.0.1:3100/ready`). Add `postgres-exporter` (`prometheuscommunity/postgres-exporter:v0.16.0`, `DATA_SOURCE_NAME: postgresql://${POSTGRES_USER:-playground}:${POSTGRES_PASSWORD:-playground}@postgres:5432/${POSTGRES_DB:-mini_commerce_playground}?sslmode=disable`, `depends_on: postgres: service_healthy`). Rewrite the "Observability profile" comment to describe the always-on behavior.
- `loki.yaml`: single binary, `auth_enabled: false`, schema `v13` + `tsdb` + `filesystem` from `2024-01-01` with 24h index period, `limits_config: retention_period: 24h, allow_structured_metadata: true`, `compactor: retention_enabled: true, delete_request_store: filesystem, working_directory: /loki/compactor`.
- `prometheus.yaml`: add job `postgres-exporter` targeting `postgres-exporter:9187`.
- `otel-collector-config.yaml`: add exporter `otlphttp/loki: endpoint: http://loki:3100/otlp`; logs pipeline exports `[otlphttp/loki]`; header comment describes the new topology.
- `datasources.yaml`: add `Loki` (`uid: loki`, `type: loki`, `url: http://loki:3100`, `jsonData.derivedFields` mapping `trace_id` to data source `tempo`); Tempo `jsonData.tracesToLogsV2: { datasourceUid: loki, filterByTraceID: true }`.

- [ ] **Step 4: Run tests**

Run: `pnpm pg:test`
Expected: PASS, including the existing `test_up_status_revisions.py`.

- [ ] **Step 5 [controller]: Live check**

Run: `./dev down && ./dev up && docker compose -f infra/docker/compose.yaml ps --format '{{.Service}} {{.Health}}'`
Expected: tempo, prometheus, loki, grafana healthy; postgres-exporter running; `curl -s localhost:3030/grafana/api/health` returns `"database": "ok"`; `curl -s 'localhost:9090/api/v1/query?query=pg_up'` returns value `1`. Then `docker stop` grafana's port holder simulation: run `./dev up` with `GRAFANA_PORT` held by `python3 -m http.server 3030 --bind 127.0.0.1`; expected exit 0 plus the degraded warning.

- [ ] **Step 6 [controller]: Commit**

```bash
git add infra/ scripts/pg/
git commit -m "feat(obs): start the observability stack with every ./dev up target"
```

---

### Task 2: BFF metrics and redacted OTLP logs

**Files:**
- Create: `apps/bff/src/common/redact.ts`, `apps/bff/src/common/redact.spec.ts`
- Create: `apps/bff/src/common/otel-logger.ts`, `apps/bff/src/common/otel-logger.spec.ts`
- Modify: `apps/bff/src/common/telemetry.ts`, `apps/bff/src/main.ts`, `apps/bff/package.json`, `infra/docker/compose.yaml` (bff `environment`)

**Interfaces:**
- Produces: `redactSessionIds(message: string): string`; `class OtelLogger extends ConsoleLogger` with `constructor(options?: { otelLogger?: import("@opentelemetry/api-logs").Logger })`.
- Produces for Tasks 4 and 5: Prometheus series `http_server_request_duration_seconds_{bucket,count,sum}{service_name="bff", http_route, http_response_status_code}`; Loki streams with label `service_name="bff"`, bodies like `cart add session=<8 hex> product=... qty=...`.

- [ ] **Step 1 [controller]: Add dependencies**

Run: `pnpm --filter @mini-commerce/bff add @opentelemetry/sdk-metrics@^2.7.1 @opentelemetry/exporter-metrics-otlp-http@^0.218.0 @opentelemetry/sdk-logs@^0.218.0 @opentelemetry/exporter-logs-otlp-http@^0.218.0 @opentelemetry/api-logs@^0.218.0`
Expected: lockfile updated, install succeeds.

- [ ] **Step 2: Write the failing tests**

`redact.spec.ts`:
```ts
it("hashes a session id to the first 8 hex chars of its SHA-256", () => {
  expect(redactSessionIds("cart add session=abc product=p qty=1"))
    .toBe("cart add session=ba7816bf product=p qty=1");
});
it("hashes every session id in a message", () => {
  expect(redactSessionIds("a session=abc b session=abc"))
    .toBe("a session=ba7816bf b session=ba7816bf");
});
it("leaves messages without a session id unchanged", () => {
  expect(redactSessionIds("GET /products 200 3ms")).toBe("GET /products 200 3ms");
});
it("leaves an empty session value unchanged", () => {
  expect(redactSessionIds("session= x")).toBe("session= x");
});
```

`otel-logger.spec.ts` (sdk-logs `LoggerProvider` + `SimpleLogRecordProcessor(new InMemoryLogRecordExporter())`, `otelLogger = provider.getLogger("test")`, `vi.spyOn(process.stdout, "write")`):
```ts
it("emits a redacted INFO record with the Nest context", () => {
  new OtelLogger({ otelLogger }).log("cart add session=abc qty=1", "CartService");
  const [rec] = exporter.getFinishedLogRecords();
  expect(rec.body).toBe("cart add session=ba7816bf qty=1");
  expect(rec.severityText).toBe("INFO");
  expect(rec.attributes["log.context"]).toBe("CartService");
});
it("never writes the raw session id to stdout", () => {
  new OtelLogger({ otelLogger }).log("cart add session=abc qty=1", "CartService");
  expect(writes.join("")).not.toContain("session=abc");
  expect(writes.join("")).toContain("session=ba7816bf");
});
it("maps error to ERROR severity", () => {
  new OtelLogger({ otelLogger }).error("boom", undefined, "HttpExceptionFilter");
  expect(exporter.getFinishedLogRecords()[0].severityText).toBe("ERROR");
});
it("carries the active span's trace id", () => { /* start a span with a BasicTracerProvider, log inside context.with(...), expect rec.spanContext?.traceId to equal the span's */ });
```

- [ ] **Step 3: Run to verify they fail**

Run: `pnpm --filter @mini-commerce/bff exec vitest run src/common/redact.spec.ts src/common/otel-logger.spec.ts`
Expected: FAIL, modules not found.

- [ ] **Step 4: Implement**

- `redact.ts`: regex `/session=([^\s,;&]+)/g`, replacement `session=` + `createHash("sha256").update(id).digest("hex").slice(0, 8)`.
- `otel-logger.ts`: override `log`, `error`, `warn`, `debug`, `verbose`; redact string messages, call `super`, then `otelLogger.emit({ severityNumber, severityText, body, attributes: { "log.context": context }, context: context.active() })`. Default `otelLogger` is `logs.getLogger("bff")`.
- `telemetry.ts`: add `metricReader: new PeriodicExportingMetricReader({ exporter: new OTLPMetricExporter({ url: `${endpoint}/v1/metrics` }) })` and `logRecordProcessors: [new BatchLogRecordProcessor(new OTLPLogExporter({ url: `${endpoint}/v1/logs` }))]` to the existing `NodeSDK`. Keep the no-endpoint no-op.
- `main.ts`: `NestFactory.create(AppModule, { bufferLogs: true, logger: [...] })` then `app.useLogger(new OtelLogger())` before the global pipes. Update the bootstrap comment (telemetry is no longer a placeholder).
- `compose.yaml` bff env: `OTEL_SEMCONV_STABILITY_OPT_IN: http`, `OTEL_METRIC_EXPORT_INTERVAL: "5000"`, `OTEL_BLRP_SCHEDULE_DELAY: "1000"`.

- [ ] **Step 5: Run tests**

Run: `pnpm --filter @mini-commerce/bff test && pnpm --filter @mini-commerce/bff typecheck`
Expected: PASS.

- [ ] **Step 6 [controller]: Live check**

Run: `./dev up`, then `curl -s localhost:3001/products >/dev/null`, wait 10 s, `curl -s 'localhost:9090/api/v1/query?query=http_server_request_duration_seconds_count{service_name="bff"}'`.
Expected: non-empty `result` with `http_route` labels. `curl -s -G localhost:3100/loki/api/v1/query_range --data-urlencode 'query={service_name="bff"}' --data-urlencode since=5m` returns BFF lines.

- [ ] **Step 7 [controller]: Commit**

```bash
git add apps/bff pnpm-lock.yaml infra/docker/compose.yaml
git commit -m "feat(bff): export metrics and redacted logs over OTLP"
```

---

### Task 3: Every Punch job exports k6 metrics, tagged by job and run

**Files:**
- Modify: `scripts/k6-wrapper.sh`, `infra/docker/compose.performance.yaml` (`k6`, `k6-browser` env; delete `k6-otel` and the external `mini_commerce` network if nothing else uses it)
- Test: `scripts/pg/tests/test_k6_wrapper.py`
- Modify: any test or doc that names `k6-otel` (`grep -rn k6-otel scripts tests docs infra`)

**Interfaces:**
- Produces for Task 4: Prometheus labels `punch_job` (script basename without `.js`, e.g. `http-cart`) and `punch_run_id` (`<UTC yyyymmddTHHMMSSZ>-<first 6 chars of hostname>`) on every `k6_*` series.

- [ ] **Step 1: Write the failing tests** in `test_k6_wrapper.py`

```python
def test_run_gets_job_and_run_tags(self):
    # args ["run", "/scripts/scenarios/http-cart/http-cart.js", "--config", "/k6/config.json"], no SCENARIO
    # captured args: ["run", "--tag", "punch_job=http-cart", "--tag", <matches r"punch_run_id=\d{8}T\d{6}Z-\S{1,6}">, "/scripts/scenarios/http-cart/http-cart.js", "--config", "/k6/config.json"]

def test_scenario_resolved_script_is_tagged_with_its_name(self):
    # SCENARIO=browser-cart, args ["run"] -> contains "punch_job=browser-cart"

def test_non_run_subcommands_are_untouched(self):
    # args ["version"] -> captured exactly ["version"]

def test_existing_scenario_override_tests_still_pass(self):
    # (existing tests updated only where the tag insertion changes positions)
```

- [ ] **Step 2: Run to verify they fail**

Run: `pnpm pg:test`
Expected: FAIL on the new tag assertions.

- [ ] **Step 3: Implement**

- `k6-wrapper.sh`: after script resolution, when `$1` is `run`, rebuild argv as `run --tag punch_job=<basename of the script arg, .js stripped> --tag punch_run_id=<id> <rest>`. POSIX `sh` only.
- `compose.performance.yaml`: add the four `K6_*` values from Global Constraints to `k6` and `k6-browser`; delete `k6-otel`; update the header comments.

- [ ] **Step 4: Run tests**

Run: `pnpm pg:test`
Expected: PASS.

- [ ] **Step 5 [controller]: Live check, collector up**

Run: `docker compose -f infra/docker/compose.performance.yaml build k6 k6-browser`, then `./dev perf:http-purchase --quick` and `./dev perf:browser-purchase --quick` (stack plus `./dev up web` running). Poll `curl -s 'localhost:9090/api/v1/series?match[]={punch_job="http-purchase"}'` up to 30 s.
Expected: series present with a `punch_run_id` label; same for `browser-purchase`. Save `curl -s localhost:9090/api/v1/label/__name__/values | python3 -m json.tool | grep '"k6_'` to the scratchpad as `k6-metric-names.txt` for Task 4.

- [ ] **Step 6 [controller]: Live check, collector down**

Run: `docker compose -f infra/docker/compose.yaml stop otel-collector`, then `./dev perf:http-purchase --quick; echo $?`, then `docker compose -f infra/docker/compose.yaml start otel-collector`.
Expected: exit 0 as with the collector up. If k6 fails at start instead, the wrapper must only add `K6_OUT` when `nc -z host.docker.internal 4317` succeeds (move `K6_OUT` out of compose into that wrapper branch, add a wrapper test with a fake `nc`), then re-run this step.

- [ ] **Step 7 [controller]: Commit**

```bash
git add scripts/k6-wrapper.sh scripts/pg/tests/test_k6_wrapper.py infra/docker/compose.performance.yaml
git commit -m "feat(perf): export k6 metrics from every Punch job, tagged by job and run"
```

---

### Task 4: Health and Load tests dashboards

**Files:**
- Create: `infra/observability/grafana/dashboards/expresso-health.json`, `infra/observability/grafana/dashboards/expresso-load.json`
- Delete: `infra/observability/grafana/dashboards/bff-overview.json`
- Test: `scripts/pg/tests/test_grafana_dashboards.py`

**Interfaces:**
- Consumes: metric names from Task 2 and `k6-metric-names.txt` from Task 3; data source UIDs from Task 1.
- Produces for Tasks 5 and 6: dashboards reachable at `/grafana/d/expresso-health` and `/grafana/d/expresso-load`.

- [ ] **Step 1: Write the failing tests** in `test_grafana_dashboards.py` (stdlib `json` + `re`)

```python
def test_dashboards_exist_with_fixed_uids(self):  # {"expresso-health", "expresso-load"} == uids of *.json in the folder
def test_every_datasource_ref_uses_a_known_uid(self):  # walk panels and targets and templating; every datasource.uid in {"prometheus", "tempo", "loki"}
def test_no_query_groups_by_url_or_name(self):  # no expr matches r"by\s*\([^)]*\b(url|name)\b"
def test_load_has_job_and_run_variables(self):  # templating names include "punch_job" and "punch_run_id"
def test_health_never_queries_k6(self):  # no expr in expresso-health contains "k6_"
def test_load_p95_is_in_milliseconds(self):  # the panel titled "p95 latency: k6 vs BFF" has unit "ms" and its BFF expr multiplies by 1000
def test_bff_overview_is_gone(self):
```

- [ ] **Step 2: Run to verify they fail**

Run: `pnpm pg:test`
Expected: FAIL.

- [ ] **Step 3: Implement**

Panels follow the spec's sketch. Health (default range `now-15m`, refresh `10s`): stats for request rate, 5xx share, p95 (all exclude `http_route="/health"`); time series of p95 per route; Postgres `pg_stat_database_numbackends` for the app database; Tempo table of recent `bff` traces; Loki logs panel `{service_name="bff"} | severity_text=~"ERROR|WARN"`; one stat for probe traffic on `/health`. Panels with no data show "No traffic" or "No errors" through `noValue`. Load tests (default range `now-1h`): VUs, iterations per second, check pass rate, "p95 latency: k6 vs BFF" (k6 http and browser durations in ms; BFF `1000 * histogram_quantile(...)`), errors by job; every k6 query filters `{punch_job=~"$punch_job", punch_run_id=~"$punch_run_id"}`. Metric names come from `k6-metric-names.txt`, not from memory.

- [ ] **Step 4: Run tests**

Run: `pnpm pg:test`
Expected: PASS.

- [ ] **Step 5 [controller]: Live check**

Run: `docker compose -f infra/docker/compose.yaml restart grafana`, open `http://localhost:3030/grafana/d/expresso-health` and `/d/expresso-load` after one quick Punch job.
Expected: every panel renders data or its `noValue` text; no "datasource not found" errors.

- [ ] **Step 6 [controller]: Commit**

```bash
git add infra/observability/grafana scripts/pg/tests/test_grafana_dashboards.py
git commit -m "feat(obs): add the Health and Load tests dashboards"
```

---

### Task 5: Smoke covers the observability stack

**Files:**
- Modify: `scripts/pg/smoke.py`
- Test: `scripts/pg/tests/test_smoke_observability.py`

**Interfaces:**
- Consumes: Grafana, Prometheus, Loki endpoints (Task 1), BFF signals (Task 2), dashboard UIDs (Task 4).
- Produces: `smoke._session_hash(sid: str) -> str`; `smoke._assert_redacted(lines: Sequence[str], sid: str) -> None` (raises `HttpError`); `smoke._observability_checks(jar: http.cookiejar.CookieJar) -> List[bool]`.

- [ ] **Step 1: Write the failing tests**

```python
def test_session_hash_matches_the_bff(self):
    self.assertEqual(smoke._session_hash("abc"), "ba7816bf")

def test_redacted_lines_pass(self):
    smoke._assert_redacted(["cart add session=ba7816bf product=p qty=1"], "abc")

def test_raw_sid_fails(self):
    with self.assertRaises(HttpError):
        smoke._assert_redacted(["cart add session=abc product=p qty=1"], "abc")

def test_missing_hashed_line_fails(self):
    with self.assertRaises(HttpError):
        smoke._assert_redacted(["GET /products 200 3ms"], "abc")
```

- [ ] **Step 2: Run to verify they fail**

Run: `pnpm pg:test`
Expected: FAIL, attribute missing.

- [ ] **Step 3: Implement**

`_observability_checks(jar)` runs, in order, after the existing BFF checks and before the visualizer checks, each through `_check`:
1. `GET  :3030/grafana/api/health` returns 200 with `database == "ok"`.
2. `GET  /grafana/api/dashboards/uid/{expresso-health,expresso-load}` both 200 (anonymous).
3. `GET  /grafana/api/datasources/uid/{prometheus,tempo,loki}/health` all 200 with `status == "OK"`, basic auth from `GRAFANA_ADMIN_USER` and `GRAFANA_ADMIN_PASSWORD` (default `admin`/`admin`).
4. Prometheus `http_server_request_duration_seconds_count{service_name="bff"}` non-empty, polled up to 30 s.
5. Prometheus `pg_up` equals 1.
6. Loki `{service_name="bff"} |= "cart add"` over the last 15 minutes, polled up to 30 s, passes `_assert_redacted` against the `sid` cookie value in `jar`.
Plus, when `port_in_use(WEB_PORT)`: `GET  :3000/grafana/api/health` returns 200. On any failure the footer hints `./dev up` and `./dev status`. Ports come from `pg.paths`.

- [ ] **Step 4: Run tests**

Run: `pnpm pg:test`
Expected: PASS.

- [ ] **Step 5 [controller]: Live check**

Run: `./dev up web && ./dev smoke`
Expected: `All 31 smoke checks passed.` (24 existing + 6 observability + 1 web proxy; +3 more when the visualizer runs).

- [ ] **Step 6 [controller]: Commit**

```bash
git add scripts/pg/smoke.py scripts/pg/tests/test_smoke_observability.py
git commit -m "test(smoke): check Grafana, its data sources, and redacted BFF logs"
```

---

### Task 6: Health and Load tests tabs replace Performance and API

**Files:**
- Create: `apps/web/src/lib/sections/section-id.ts`, `section-id.test.ts`
- Create: `apps/web/src/lib/grafana/dashboards.ts`, `dashboards.test.ts`
- Create: `apps/web/src/components/sections/GrafanaDashboardSection.tsx`
- Modify: `apps/web/src/components/system/SectionProvider.tsx`, `apps/web/src/components/system/AppShell.tsx` (nav only), `apps/web/app/page.tsx`, `apps/web/next.config.mjs`, `apps/web/Dockerfile`, `infra/docker/compose.yaml` (web args and env)
- Delete: `apps/web/src/components/sections/PerformanceSection.tsx`, `apps/web/src/components/performance/`, `apps/web/src/lib/performance/`, `apps/web/tests/uat/performance-playground.spec.ts`
- Modify e2e: `tests/e2e/tests/stage-narrow-layout.spec.ts`, `visual-integrity.spec.ts`, `frontend-certification.spec.ts`, `catalog-copy-and-controls.spec.ts` (remove the API-card test), `tests/e2e/TEST_PLAN.md`
- `DevSection.tsx` is deleted in Task 7, after its picker moves; this task only stops rendering it.

**Interfaces:**
- Produces: `type SectionId = "catalog" | "orders" | "health" | "load"`; `SECTION_IDS`; `parseSectionId(value: string | null): SectionId`; `GRAFANA_DASHBOARDS = { health: "expresso-health", load: "expresso-load" } as const`; `grafanaDashboardUrl(uid: string): string`; `<GrafanaDashboardSection uid title description />` with test ids `grafana-frame` and `grafana-unavailable`; section test ids `home-health`, `home-load`.

- [ ] **Step 1: Write the failing tests**

```ts
// section-id.test.ts
it.each(["catalog", "orders", "health", "load"])("keeps %s", (id) => expect(parseSectionId(id)).toBe(id));
it.each(["performance", "dev", null, "", "HEALTH"])("falls back to catalog for %s", (v) => expect(parseSectionId(v)).toBe("catalog"));

// dashboards.test.ts
it("builds a kiosk URL under /grafana", () =>
  expect(grafanaDashboardUrl("expresso-health")).toBe("/grafana/d/expresso-health?orgId=1&kiosk&theme=dark&refresh=10s"));
it("maps tabs to the provisioned UIDs", () =>
  expect(GRAFANA_DASHBOARDS).toEqual({ health: "expresso-health", load: "expresso-load" }));
```

- [ ] **Step 2: Run to verify they fail**

Run: `pnpm --filter @mini-commerce/web test`
Expected: FAIL, modules not found.

- [ ] **Step 3: Implement**

- `SectionProvider.tsx` imports `SectionId`, `parseSectionId` from the new lib.
- `GrafanaDashboardSection`: on mount fetches `/grafana/api/health` and `/grafana/api/dashboards/uid/${uid}`; both OK renders `<iframe data-testid="grafana-frame" title={title} src={grafanaDashboardUrl(uid)}>` filling the section; otherwise renders `data-testid="grafana-unavailable"` with the copy "Grafana is not reachable. Start the stack with ./dev up, then reload." and a Retry button. Loading state uses the existing `LoadingSkeleton`.
- `page.tsx`: remove Performance and Dev imports and branches (including `onOpenPerformance`); add `health` and `load` branches with `data-testid="home-health"` and `"home-load"`.
- `AppShell.tsx` nav: `{ section: "health", label: "Health", icon: Activity }`, `{ section: "load", label: "Load tests", icon: Gauge }`.
- `next.config.mjs`: `GRAFANA_INTERNAL_URL` (default `http://localhost:3030`, trailing slash stripped) and rewrite `{ source: "/grafana/:path*", destination: `${GRAFANA_INTERNAL_URL}/grafana/:path*` }`; extend the header comment.
- `Dockerfile`: `ARG GRAFANA_INTERNAL_URL=http://localhost:3030` and matching `ENV`. `compose.yaml` web: build arg and runtime env `GRAFANA_INTERNAL_URL: ${GRAFANA_INTERNAL_URL:-http://grafana:3000}`.
- e2e: nav labels Performance and API become Health and Load tests, test ids `home-performance`/`home-dev` become `home-health`/`home-load`; add to `frontend-certification.spec.ts` a test that `/?tab=performance` and `/?tab=dev` show Catalog, and a test that routes `**/grafana/api/health` to 503 and expects `grafana-unavailable` on both tabs.

- [ ] **Step 4: Run tests**

Run: `pnpm --filter @mini-commerce/web test && pnpm --filter @mini-commerce/web typecheck && pnpm lint`
Expected: PASS.

- [ ] **Step 5 [controller]: Browser check**

Run: `./dev up web` (rebuilds web), then `pnpm --filter @mini-commerce/e2e exec playwright test stage-narrow-layout visual-integrity frontend-certification catalog-copy-and-controls`.
Expected: all pass except the 9 failures already recorded on main (compare against a main run). Manually open `http://localhost:3000/?tab=health`: the dashboard renders inside the tab.

- [ ] **Step 6 [controller]: Commit**

```bash
git add apps/web infra/docker/compose.yaml tests/e2e
git commit -m "feat(web): replace the Performance and API tabs with Grafana dashboards"
```

---

### Task 7: Demo scenario picker moves into the Demo Mode banner

**Files:**
- Create: `apps/web/src/lib/demo/scenarios.ts`, `scenarios.test.ts`
- Create: `apps/web/src/components/system/DemoScenarioSelect.tsx`
- Modify: `apps/web/src/components/system/AppShell.tsx` (banner)
- Delete: `apps/web/src/components/sections/DevSection.tsx`
- Modify e2e: `tests/e2e/tests/demo-scenarios.spec.ts`

**Interfaces:**
- Consumes: `getMockScenario`, `setMockScenario`, `type MockScenario` from `@/lib/api/expresso-api`.
- Produces: `DEMO_SCENARIOS: readonly { value: MockScenario; label: string; description: string }[]`; `<DemoScenarioSelect />` rendering a `<select aria-label="Demo scenario">`.

- [ ] **Step 1: Write the failing test**

```ts
it("lists the six scenarios in order with their labels", () =>
  expect(DEMO_SCENARIOS.map((s) => [s.value, s.label])).toEqual([
    ["happy", "Happy Path"], ["loading", "Loading State"], ["empty", "Empty State"],
    ["error", "API Error"], ["cart-filled", "Cart Filled"], ["checkout-failure", "Checkout Fail"],
  ]));
```

Descriptions are copied verbatim from `DevSection.tsx` lines 203-233.

- [ ] **Step 2: Run to verify it fails**

Run: `pnpm --filter @mini-commerce/web exec vitest run src/lib/demo/scenarios.test.ts`
Expected: FAIL, module not found.

- [ ] **Step 3: Implement**

- `DemoScenarioSelect`: initial value from `getMockScenario()` after mount; on change `setMockScenario(v)` then `globalMutate(() => true, undefined, { revalidate: true })` from `useSWRConfig()`; options show `label`, `title` attribute shows `description`.
- `AppShell.tsx`: render `<DemoScenarioSelect />` inside the Demo Mode banner, between the message and the Disable button, only while `isDemoMode`. The mobile menu keeps only its toggle.
- Delete `DevSection.tsx`; nothing may import it.
- `demo-scenarios.spec.ts`: `pickScenario` becomes `page.getByLabel("Demo scenario").selectOption({ label })`; the rest of the test stays.

- [ ] **Step 4: Run tests**

Run: `pnpm --filter @mini-commerce/web test && pnpm --filter @mini-commerce/web typecheck && pnpm lint`
Expected: PASS; `grep -rn DevSection apps/web` prints nothing.

- [ ] **Step 5 [controller]: Browser check**

Run: Playwright `demo-scenarios` spec, plus one run at a 390 px viewport confirming the select is visible and usable in the banner.
Expected: PASS.

- [ ] **Step 6 [controller]: Commit**

```bash
git add apps/web tests/e2e
git commit -m "feat(web): move the Demo Mode scenario picker into the Demo banner"
```

---

### Task 8: Documentation

**Files:**
- Modify: `docs/architecture/observability.md`, `docs/architecture/containers.md`, `docs/architecture/web-entry-point.md`, `docs/cli-reference.md`, `docs/reference/configuration.md`, `docs/next-steps/observability-grafana.md`, `docs/project-state/current-system.md`, `infra/observability/README.md`, `apps/web/README.md`, `tests/performance/k6/README.md`, `CLAUDE.md` (command block: `./dev up obs` note, smoke count)

- [ ] **Step 1: Load `technical-writing`** and update each file to describe current behavior: always-on observability services and their loopback ports, `/grafana` proxy and `GRAFANA_INTERNAL_URL`, the Health and Load tests tabs (`?tab=health`, `?tab=load`), the Demo banner picker, BFF metrics and redacted logs, k6 export and its `punch_job`/`punch_run_id` labels, Loki 24h and Prometheus 6h retention, smoke check count. In `observability-grafana.md` remove the closed metrics-reader and logs items. Dated UAT runs and older specs stay untouched.

- [ ] **Step 2: Verify**

Run: `pnpm format && grep -rnP '\x{2014}|\x{2013}' docs/architecture docs/cli-reference.md docs/reference docs/next-steps/observability-grafana.md infra/observability/README.md; grep -rn "k6-otel\|tab=performance\|tab=dev\|up obs' or" docs CLAUDE.md apps/web/README.md tests/performance/k6/README.md | grep -v 'docs/superpowers\|docs/uat\|docs/archive'`
Expected: no output from either grep.

- [ ] **Step 3 [controller]: Commit**

```bash
git add docs CLAUDE.md infra/observability/README.md apps/web/README.md tests/performance/k6/README.md
git commit -m "docs: describe the always-on Grafana stack and the new tabs"
```

---

### Task 9 [controller]: Whole-branch verification

- [ ] **Step 1:** `pnpm build && pnpm test && pnpm typecheck && pnpm lint && pnpm format --check && pnpm pg:test`. Expected: all pass.
- [ ] **Step 2:** `./dev down && time ./dev up full` on this branch and on `main`; record both times for the PR description. After the branch is pushed, add the `ci.yml` perf smoke job and one `perf-job` run's "start stack" step durations next to the same steps' last durations on `main` (the spec's start-time measurement).
- [ ] **Step 3:** `./dev smoke`. Expected: `All 34 smoke checks passed.` with web and visualizer running.
- [ ] **Step 4:** `./dev perf:workflow http-cart http-orders:quick`; both runs appear in Load tests filtered by `punch_job`.
- [ ] **Step 5:** Request the whole-branch review (`superpowers:requesting-code-review`), then hand off with `superpowers:finishing-a-development-branch`.
