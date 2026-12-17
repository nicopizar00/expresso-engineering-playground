# Mini Commerce Engineering Playground

A small, runnable mini-commerce store (catalog → cart → checkout → orders →
3D visualizer) used for software engineering, testing, observability, and
performance practice. The committed system has a NestJS modular-monolith BFF,
a single-page Next.js web app, a static Three.js visualizer, and PostgreSQL.

**Live demo:** <https://expresso-engineering-playground.vercel.app>. The first
visit after a quiet spell takes about 30 seconds to load the catalog. How it is
hosted and deployed: [`docs/public-demo.md`](./docs/public-demo.md).

## Prerequisites

- **Docker** with Compose v2 (Docker Desktop on macOS; Docker Engine + the
  Compose plugin on Linux).
- **Python ≥ 3.9** on `PATH` (runs the `./dev` orchestrator).
- **jq** (optional, for the curl examples).

Node and pnpm are only needed for host-mode development. See
[`docs/local-development.md`](./docs/local-development.md#host-mode-node--pnpm).

## Quick start

```bash
cp .env.example .env                     # gitignored local config
git submodule update --init --recursive  # vendor/punch performance tooling
./dev doctor                             # check Docker, Python, ports
./dev up                                 # core: postgres + otel-collector + bff + observability (auto-migrate + seed; rebuilds app images whose source changed)
./dev smoke                              # run 30 smoke checks, including one SSE frame
```

Expected final line:

```
All 30 smoke checks passed.
```

Add more of the stack with `./dev up web`, `./dev up viz`, or `./dev up full`.
`./dev up obs` is an alias for `./dev up` (core). Stop with `./dev down`.

| URL                              | Service                             | Started by     |
| -------------------------------- | ----------------------------------- | -------------- |
| <http://localhost:3000>          | Web app (single-page shell)         | `./dev up web` |
| <http://localhost:3001>          | BFF API (`/health`, `/products`, …) | `./dev up`     |
| <http://localhost:3002>          | 3D visualizer (standalone)          | `./dev up viz` |
| <http://localhost:3030/grafana/> | Grafana (anonymous Viewer access)   | `./dev up`     |

To edit in Grafana, sign in with the admin account. `GRAFANA_ADMIN_USER` and `GRAFANA_ADMIN_PASSWORD` both default to `admin`.

## Performance testing with Punch

Load tests are k6 scenarios run by **Punch**, a job orchestrator vendored
as a git submodule at `vendor/punch/`. Each `./dev perf:<job>` picks one
Punch job (a YAML file); Punch validates it, plans its data, and runs it once through
Docker Compose. Punch needs its pinned Python dependency and the k6 image:

```bash
python3 -m pip install -r vendor/punch/requirements.txt
docker compose -f infra/docker/compose.performance.yaml build k6
./dev perf:http-purchase --config 1-iteration
```

Start from the [Punch integration and documentation index](./docs/architecture/punch-implementation.md):
how Expresso uses Punch, plus links to Punch's Reference Architecture and
Implementation Guide, README, specs, and validation contract. Expresso-side
jobs and datasets: [`docs/performance/orchestrator.md`](./docs/performance/orchestrator.md).

## Repository layout

```
apps/
  bff/             NestJS API
  web/             Next.js 14 App Router frontend
  visualizer-3d/   Static Three.js scene served via nginx
packages/          Shared TypeScript libraries
tests/             Cross-app suites (integration, contract, e2e, performance)
infra/             Docker Compose stacks + observability configs
scripts/pg/        Python orchestrator package (driven by ./dev)
vendor/punch/      Punch performance-job engine (git submodule)
docs/              Documentation hub
```

## Where to go next

- [`docs/project-state/current-system.md`](./docs/project-state/current-system.md):
  current behavior, boundaries, and runtime topologies.
- [`docs/local-development.md`](./docs/local-development.md): full
  walkthrough (curl tour, web app, visualizer, hot reload, k6, teardown) and
  troubleshooting.
- [`docs/cli-reference.md`](./docs/cli-reference.md): the `./dev` command and
  flag inventory and wrapper entry points.
- [`docs/architecture/punch-implementation.md`](./docs/architecture/punch-implementation.md):
  Punch integration and documentation index.
- [`docs/README.md`](./docs/README.md): documentation hub.
- [`CLAUDE.md`](./CLAUDE.md): Claude Code project guide.
