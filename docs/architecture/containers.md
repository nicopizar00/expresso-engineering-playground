# Containers: C4 level 2

> Status: Reviewed against HEAD 800ac16 by a fresh reader.

This page owns the main Docker Compose topology. Drift anchors:
`infra/docker/compose.yaml`, `infra/docker/compose.dev.yaml`, and
`infra/docker/compose.performance.yaml`.

## Container map

```mermaid
flowchart LR
  classDef coreSvc fill:#eef6ff,stroke:#2a6fc4,color:#000;
  classDef webSvc  fill:#fff5e6,stroke:#c47a2a,color:#000;
  classDef vizSvc  fill:#f5e6ff,stroke:#7a2ac4,color:#000;
  classDef adminSvc fill:#fff0f0,stroke:#c42a2a,color:#000;
  classDef obsSvc  fill:#e6fff0,stroke:#2ac46f,color:#000;
  classDef ext     fill:#f5f5f5,stroke:#999,color:#444;

  Browser["Host browser"]:::ext

  subgraph core["Unprofiled core services"]
    BFF["bff<br/>NestJS :3001"]:::coreSvc
    PG[("postgres<br/>:5432")]:::coreSvc
    OTEL["otel-collector<br/>:4317/:4318"]:::coreSvc
  end

  subgraph web["Profile: web"]
    Web["web<br/>Next.js :3000"]:::webSvc
  end

  subgraph viz["Profile: viz"]
    Viz["visualizer-3d<br/>nginx :80, host :3002"]:::vizSvc
  end

  subgraph admin["Profile: admin"]
    Studio["prisma-studio<br/>:5555"]:::adminSvc
  end

  subgraph obs["Unprofiled observability services"]
    Tempo["tempo<br/>:3200"]:::obsSvc
    Prom["prometheus<br/>:9090"]:::obsSvc
    Loki["loki<br/>:3100, host :3101"]:::obsSvc
    Exporter["postgres-exporter<br/>:9187"]:::obsSvc
    Graf["grafana<br/>:3000, host :3030"]:::obsSvc
  end

  Browser --> Web
  Browser -. "standalone" .-> Viz
  Browser -. "Grafana UI" .-> Graf

  Web -->|"/api/bff/*"| BFF
  Web -->|"/viz/*"| Viz
  Web -->|"/grafana/*"| Graf
  Viz -->|"/api/bff/*"| BFF
  BFF --> PG
  Studio --> PG

  BFF -->|"OTLP"| OTEL
  OTEL -->|"traces"| Tempo
  Prom -->|"scrapes :8889"| OTEL
  OTEL -->|"logs"| Loki
  Prom -->|"scrapes :9187"| Exporter
  Exporter --> PG
  Graf --> Loki
  Graf --> Tempo
  Graf --> Prom
```

The arrows for API and asset rewrites represent server requests. Both
visualizer surfaces fetch scene data from same-origin `/api/bff`: the web app
proxies it for the embed, and nginx proxies it for the standalone page. Smoke checks and protocol k6 tests are separate direct BFF clients.

## CLI targets and Compose profiles

| CLI target       | Brings up                                              | Activated by     |
| ---------------- | ------------------------------------------------------ | ---------------- |
| `core` (default) | PostgreSQL, BFF, collector, and observability services | `./dev up`       |
| `web`            | + `web`                                                | `./dev up web`   |
| `viz`            | + `visualizer-3d`                                      | `./dev up viz`   |
| `admin`          | + `prisma-studio`                                      | `./dev up admin` |
| `obs`            | Alias for `core`                                       | `./dev up obs`   |
| `full`           | all of the above                                       | `./dev up full`  |

Every target starts Tempo, Prometheus, Loki, Grafana, and postgres-exporter after PostgreSQL, the collector, and the BFF. The CLI gives the observability services one shared 120-second wait. On failure, it prints a warning and continues startup.

The `web`, `viz`, and `admin` targets enable their corresponding Compose profiles. The `full` target enables all three. The visualizer also accepts the Compose profile name `visualizer`.

`--fresh` on any `up` target removes all base-stack named volumes, including
Postgres and observability data, before running migrations and seeding.

## Service inventory

| Service             | Tech                     | Default URL                    | Role                                                              |
| ------------------- | ------------------------ | ------------------------------ | ----------------------------------------------------------------- |
| `web`               | Next.js 14 standalone    | http://localhost:3000          | Product shell + browser entry point                               |
| `bff`               | NestJS                   | http://localhost:3001          | Domain API                                                        |
| `visualizer-3d`     | nginx + vanilla Three.js | http://localhost:3002          | Standalone scene; embedded via `/viz` proxy                       |
| `postgres`          | Postgres 16              | localhost:5432                 | Commerce, asset, identity, and authentication-session persistence |
| `prisma-studio`     | Prisma Studio            | http://localhost:5555          | Database administration; direct writes emit no domain events      |
| `otel-collector`    | otel-contrib 0.110       | Host ports 4317 / 4318 / 8889  | OTLP ingest, trace and log forwarding, and metrics export         |
| `tempo`             | Grafana Tempo 2.6        | http://localhost:3200          | Trace storage                                                     |
| `prometheus`        | Prometheus 2.55          | http://localhost:9090          | Metrics scrape + storage                                          |
| `grafana`           | Grafana 11.3             | http://localhost:3030/grafana/ | Dashboards and data exploration                                   |
| `loki`              | Grafana Loki 3.3         | http://localhost:3101          | Log storage                                                       |
| `postgres-exporter` | Postgres exporter 0.16   | Compose only, port 9187        | PostgreSQL metrics                                                |

Grafana, Prometheus, Tempo, and Loki publish their host ports on `127.0.0.1`. Loki listens on port 3100 inside Compose.

## Compose files

| File                                    | Purpose                                                                                                                                                               |
| --------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `infra/docker/compose.yaml`             | Base stack with all profiles                                                                                                                                          |
| `infra/docker/compose.dev.yaml`         | Dev stages for BFF and web and `:dev` tags for all three app images; sync BFF `src/`, web `app/` and `src/`, and visualizer `public/`, with selected rebuild triggers |
| `infra/docker/compose.performance.yaml` | Separate k6 stack that does not alter the main stack lifecycle                                                                                                        |

## Browser request topology

The web app serves the workspace and proxies its API and embedded visualizer
requests over the internal Docker network. Standalone visualizer access uses
a separate origin, port 3002, whose nginx proxies `/api/bff` to the BFF. Diagram and routing rules live in
[`web-entry-point.md`](web-entry-point.md).

## Related

- BFF components: [`bff-modules.md`](bff-modules.md)
- Observability pipeline: [`observability.md`](observability.md)
- Local orchestrator: [`orchestrator-python.md`](orchestrator-python.md)
- CLI to drive these profiles: [`../cli-reference.md`](../cli-reference.md)
