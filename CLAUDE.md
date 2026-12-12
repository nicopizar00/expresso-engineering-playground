# CLAUDE.md

Guidance for Claude Code (claude.ai/code) when working in this repository.

## Working agreements (durable)

- **No AI attribution.** Never add `Co-Authored-By: Claude`,
  `Generated with Claude Code`, or any other Claude/Anthropic marker to
  commits, PR descriptions, or generated docs.
- **English** for committed content. Conversation with the owner may be
  Spanish.
- **No credentials or secrets** in committed content.
- Load the `technical-writing` skill before writing or revising technical
  documentation.

## What this repo is

An engineering playground for a mini-commerce store (catalog → cart →
checkout → orders → 3D visualizer). A modular monolith today; Phase 3
extracts modules into services. Container inventory lives in
[`docs/architecture/containers.md`](docs/architecture/containers.md); BFF
module pattern in
[`docs/architecture/bff-modules.md`](docs/architecture/bff-modules.md).

## Commands

### Developer loop

```bash
cp .env.example .env

./dev up            # postgres + otel-collector + bff (auto-migrate + seed; rebuilds app images whose source changed)
./dev up web        # + Next.js
./dev up obs        # + Tempo + Prometheus + Grafana
./dev up full       # everything
./dev dev           # docker compose watch (BFF + web hot reload)
./dev smoke         # 24 endpoint checks (typed scene shape + order temperature + orders paging + SSE frame + login + hot status), +3 visualizer checks (scene files, SSE through nginx) when viz/web run
./dev down          # stop
./dev k8s:up        # same core + web + viz stack on minikube (k8s:forward / k8s:status / k8s:down)
./dev k8s:perf:up   # Punch perf platform on minikube (Argo Workflows + SeaweedFS + registry)
./dev argocd:up     # Argo CD syncing perf platform + app from GitHub (PostSync smoke)
./k8s verify        # bash + kubectl only: same k8s/Argo work, POC check (./k8s help)
```

Full CLI matrix (with `pnpm pg:*` and `task` equivalents and the `hack`
debugging affordances) lives in
[`docs/cli-reference.md`](docs/cli-reference.md). Orchestrator internals are
documented in
[`docs/architecture/orchestrator-python.md`](docs/architecture/orchestrator-python.md).

### Build / test / check

```bash
pnpm build          # turbo run build (all packages)
pnpm test           # turbo run test (Vitest across packages)
pnpm typecheck      # turbo run typecheck (tsc --noEmit)
pnpm lint           # ESLint flat config (gates CI)
pnpm format         # Prettier (gates CI)
pnpm pg:test        # Python orchestrator unittest suite
```

### Single app / single test

```bash
pnpm --filter @mini-commerce/bff test
pnpm --filter @mini-commerce/bff test:watch
pnpm --filter @mini-commerce/bff exec vitest run path/to/file.spec.ts
pnpm --filter @mini-commerce/web dev
```

## Architecture pointers

| For                                                 | Read                                                                                     |
| --------------------------------------------------- | ---------------------------------------------------------------------------------------- |
| Container map across compose profiles               | [`docs/architecture/containers.md`](docs/architecture/containers.md)                     |
| BFF module pattern, dependency rules, invariants    | [`docs/architecture/bff-modules.md`](docs/architecture/bff-modules.md)                   |
| Browser → web → BFF/visualizer proxy                | [`docs/architecture/web-entry-point.md`](docs/architecture/web-entry-point.md)           |
| OTel pipeline                                       | [`docs/architecture/observability.md`](docs/architecture/observability.md)               |
| Local orchestrator (`./dev` / `pnpm pg:*` / `task`) | [`docs/architecture/orchestrator-python.md`](docs/architecture/orchestrator-python.md)   |
| Punch performance engine + its docs index           | [`docs/architecture/punch-implementation.md`](docs/architecture/punch-implementation.md) |

## Phase context

- **Phase 1** (shipped): NestJS modular monolith.
- **Phase 2** (in progress, ~done): Prisma+Postgres persistence, OpenTelemetry,
  unified Python orchestrator, observability stack, SSE for the visualizer,
  shared HTTP contracts, per-session carts.
- **Phase 3** (planned): Extract modules into services, expand contract
  enforcement, replace in-process events with a broker.

## Next-steps workflow

- Each open thread has a self-contained `.md` under `docs/next-steps/`.
- Anchor source TODOs with `TODO(next-steps/<topic>)` so `grep` finds them.
- To pick the next iteration, read
  [`docs/next-steps/README.md`](docs/next-steps/README.md), then use
  `EnterPlanMode` to design before editing.

## 3D Visualizer (active feature)

`apps/visualizer-3d/public/` is a static ESM module graph. `scene.js` is a
thin orchestrator; per-concern code lives in `materials.js`, `geometry/`,
`objects/`, `layout/`, and `transport.js`. Module map:
[`apps/visualizer-3d/README.md`](apps/visualizer-3d/README.md); art rules in
[`docs/visualizer/art-direction.md`](docs/visualizer/art-direction.md);
Classic Espresso cup record in
[`docs/next-steps/ps1-espresso-cup.md`](docs/next-steps/ps1-espresso-cup.md).

New domain assets: add a `docs/next-steps/<topic>.md`, then follow the
`buildEspressoGroup` + `ESPRESSO_CFG` pattern in `objects/espresso-cup.js`
and dispatch from `layout/render.js`.

## Performance engineering

The Python-first k6 Docker layer is the repo's native performance
orchestration capability; the engine is Punch (`vendor/punch/`).

- Design + invariants: [`docs/performance/orchestrator.md`](docs/performance/orchestrator.md)
- Validation evidence rules: [`docs/performance/validation.md`](docs/performance/validation.md)
- Scenario library: [`tests/performance/k6/README.md`](tests/performance/k6/README.md)
- Punch boundary + docs index: [`docs/architecture/punch-implementation.md`](docs/architecture/punch-implementation.md)
- Run from a fresh checkout: `./dev perf:http-purchase --config 1-iteration`
- Kubernetes runtime (Argo Workflows/Argo CD, no Python in cluster): [`docs/performance/k8s-runtime.md`](docs/performance/k8s-runtime.md); `./dev perf:<id> --runtime k8s`
- Workflows: `./dev perf:workflow http-cart http-orders:5-vu-5m` runs jobs in order, each step reading the previous steps' datasets; the `perf-job` and `perf-workflow` GitHub workflows run single jobs and Punch workflows on demand ([`docs/performance/orchestrator.md`](docs/performance/orchestrator.md#github-actions-perf-job-and-perf-workflow))

Core `scripts/pg/` stays standard-library-only. Performance commands load the
public Punch job engine, so initialize the submodule and install its
pinned dependency before the first `./dev perf:*` command:

```bash
git submodule update --init --recursive
python3 -m pip install -r vendor/punch/requirements.txt
docker compose -f infra/docker/compose.performance.yaml build k6
```

Each performance command selects one repository-owned Punch job (YAML); Punch
loads, validates, and runs it once through Docker Compose. Jobs declare
datasets in `spec.data`; a producer writes its dataset only with
`--produce <dataset>` (e.g. `./dev perf:http-cart --produce carts`), and a
consumer such as `http-orders` fails before Docker until its dataset exists.

A `vendor/punch` pointer bump must reference a Punch commit already pushed to
its remote, or CI checkout fails.
