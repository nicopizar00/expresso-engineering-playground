# Observability pipeline

The local stack collects traces, metrics, and logs through `infra/observability/otel-collector-config.yaml`. See [container startup and ports](containers.md) for how the CLI starts the services.

## Pipeline

```mermaid
flowchart LR
  classDef sdk fill:#fff5e6,stroke:#c47a2a,color:#000;
  classDef coll fill:#eef6ff,stroke:#2a6fc4,color:#000;
  classDef store fill:#e6fff0,stroke:#2ac46f,color:#000;
  classDef ui fill:#f5e6ff,stroke:#7a2ac4,color:#000;

  BFF["bff<br/>OTel SDK<br/>NodeSDK + HTTP exporter"]:::sdk
  Coll["otel-collector<br/>(otel-contrib 0.110)"]:::coll
  Tempo[("tempo<br/>:3200")]:::store
  Prom[("prometheus<br/>:9090")]:::store
  Graf["grafana<br/>:3030"]:::ui

  Loki[("loki")]:::store
  PG[("postgres")]:::store
  Exporter["postgres-exporter<br/>:9187"]:::coll
  Web["web"]:::ui
  K6["k6 and k6-browser"]:::sdk

  Web -->|"/grafana"| Graf
  K6 -->|"OTLP gRPC<br/>:4317"| Coll
  BFF -->|"OTLP HTTP<br/>:4318"| Coll
  Coll -->|"traces"| Tempo
  Coll -->|"OTLP logs"| Loki
  Prom -->|"scrapes :8889"| Coll
  Prom -->|"scrapes :9187"| Exporter
  Exporter --> PG
  Graf --> Loki
  Graf --> Tempo
  Graf --> Prom
```

Docker publishes the collector's OTLP ports 4317 and 4318 on all host interfaces. The k6 containers reach the gRPC port through the host gateway. Any client that can reach these ports can submit telemetry, including logs that the collector forwards to Loki. See `infra/docker/compose.yaml` and `infra/docker/compose.performance.yaml`.

## Signals and storage

| Signal           | Source                                                                                 | Collection                                                                                                                                                                                                                |
| ---------------- | -------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| BFF traces       | `apps/bff/src/common/telemetry.ts`                                                     | NodeSDK instruments HTTP, Express, and PostgreSQL. The collector forwards traces to Tempo.                                                                                                                                |
| BFF metrics      | `apps/bff/src/common/telemetry.ts`, `infra/docker/compose.yaml`                        | The metric reader exports to `/v1/metrics` over OTLP HTTP every 5 seconds. `OTEL_SEMCONV_STABILITY_OPT_IN=http` yields `http_server_request_duration_seconds_*` with `http_route` and `http_response_status_code` labels. |
| BFF logs         | `apps/bff/src/common/otel-logger.ts`, `infra/observability/otel-collector-config.yaml` | The Nest logger writes to stdout and OTLP HTTP at `/v1/logs`. The collector forwards logs to Loki at `/otlp`.                                                                                                             |
| Database metrics | `infra/observability/prometheus.yaml`                                                  | Prometheus scrapes `postgres-exporter:9187`.                                                                                                                                                                              |
| Load metrics     | [k6 telemetry](../../tests/performance/k6/README.md#telemetry)                         | Prometheus scrapes k6 and BFF metrics from the collector at `:8889`.                                                                                                                                                      |

The Nest logger includes the active trace ID when available. It replaces the ID in each `session=<id>` with the first eight hexadecimal characters of its SHA-256 hash before both exports.

Prometheus retains metrics for 6 hours. Loki retains logs for 24 hours, the minimum for its 24-hour TSDB index. See `infra/docker/compose.yaml` and `infra/observability/loki.yaml`.

## Grafana

Provisioning in `infra/observability/grafana/` defines the `prometheus`, `tempo`, and `loki` data source UIDs. Tempo links traces to Loki logs. Loki's `trace_id` derived field links logs to Tempo traces.

The Health dashboard uses UID `expresso-health`. The Load tests dashboard uses UID `expresso-load`. See [Latency percentiles](../../tests/performance/k6/README.md#latency-percentiles) for the latency series in both dashboards. BFF latency panels exclude `/health` and the SSE endpoint `/visualization/events`.

The web app serves `/grafana/` as an anonymous, read-only proxy for the workspace tabs. Middleware strips cookies and authorization headers and returns HTTP 404 for Grafana login and logout. Grafana grants anonymous users the Viewer role and allows embedding. [Workspace routing](web-entry-point.md#workspace-routing)

At the default ports, `http://localhost:3030/` redirects to the web origin's `/grafana/` because `GF_SERVER_ROOT_URL` points at the web app. When the web app is down, open `http://localhost:3030/grafana/` directly. Admin access is available only through the loopback listener at `http://127.0.0.1:3030/grafana/`.

## `./dev hack trace`

`./dev hack trace <METHOD> <path> [--body JSON]`:

1. Generates a W3C `traceparent` header.
2. Calls the BFF with it.
3. Polls Tempo for the trace ID until the spans appear.
4. Pretty-prints the span tree.

If Tempo is unreachable, the command prints `Run ./dev status`.

```bash
./dev up
./dev hack trace GET /products
./dev hack trace POST /orders --body '{}'
```

## Follow-ups

See [open observability work](../next-steps/observability-grafana.md).

## Related

- BFF cross-cutting concerns: [`bff-modules.md`](bff-modules.md#cross-cutting-concerns)
- Containers: [`containers.md`](containers.md)
- Orchestrator: [`orchestrator-python.md`](orchestrator-python.md)
