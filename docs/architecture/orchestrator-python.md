# Orchestrator — Python `pg` CLI

Single source of truth for local orchestration. Replaces the previous
dual-CLI setup (`./dev` bash + `scripts/playground.mjs` Node).

## Why Python

- One language for the entire orchestrator (was bash + Node + bash shims).
- Core commands are stdlib-only: no `pip install` is required for stack,
  smoke, or debugging commands. `perf:*` deliberately loads Punch's pinned
  PyYAML dependency; install it with
  `python3 -m pip install -r vendor/punch/requirements.txt`.
- Subprocess + argparse + urllib gives us everything we need for compose
  shelling, HTTP smoke checks, and SSE frame assertion.
- The `pg hack` namespace (see below) is much easier to grow in Python than
  in bash.

## Layout

```
scripts/pg/
  __main__.py     # entry: `python -m pg`
  cli.py          # dispatch (argparse-shaped, hand-rolled for colon names)
  compose.py      # docker compose wrapper (profiles + extra files)
  env.py          # .env load + auto-bootstrap from .env.example
  paths.py        # repo root, compose paths, port constants
  ansi.py         # color helpers (NO_COLOR + non-TTY aware)
  ports.py        # port-in-use + PID lookup
  http.py         # urllib + http.client helpers (incl. SSE reader)
  revision.py     # app image source revisions: ./dev up rebuilds, ./dev status reports
  doctor.py up.py down.py dev.py smoke.py seed.py
  status.py logs.py open_cmd.py perf.py k6runner.py hack.py
  perf_workflow.py   # perf:workflow: plan, size, and run jobs in order
  k8s.py          # minikube deploy of infra/k8s/ (k8s:up/forward/status/down)
  tests/          # unittest smoke tests
```

## Entry points

```mermaid
flowchart LR
  Dev["./dev &lt;cmd&gt;<br/>bash trampoline"] --> Py["python3 -m pg<br/>(scripts/pg/)"]
  Pnpm["pnpm pg:&lt;cmd&gt;<br/>(package.json scripts)"] --> Dev
  Task["task &lt;cmd&gt;<br/>(Taskfile.yml)"] --> Pnpm
  Py --> Compose["docker compose<br/>-f compose.yaml<br/>+ profile flags"]
  Compose --> Stack[("postgres / bff / web /<br/>viz / admin / obs")]
```

All three user-facing entrypoints converge on `python3 -m pg`. Pick whichever
fits your muscle memory; the behaviour is identical.

### Performance branch

`perf:*` follows a distinct, explicit dependency boundary:

```text
./dev perf:* -> repository YAML -> Punch load/validate/confirm ->
one docker compose run -> stdout/stderr log + existing HTML/JSON + opted-in datasets
```

The repository owns one Punch job file per TypeScript build entry under
`tests/performance/k6/jobs/`. The Python
adapter selects exactly one file; Punch's public APIs load it, allow-list its
environment, and construct the one Compose run. Build the image separately:

```bash
python3 -m pip install -r vendor/punch/requirements.txt
docker compose -f infra/docker/compose.performance.yaml build k6
./dev perf:http-purchase
```

Jobs exchange data through `spec.data` datasets. A producer's stdout
`[DATA <dataset>]` records are written to `tests/performance/k6/data/<dataset>.csv`
only with `--produce <dataset>`, must match the declared columns, fail the run
if none arrive, and are atomically published only after a successful run;
stderr remains log-only. A consumer fails before Docker until its datasets
exist, and receives each path as `DATA_<DATASET>_CSV`. See
[`docs/performance/orchestrator.md`](../performance/orchestrator.md#data-pipeline-specdata).

For the engine's architecture and a clean-room implementation path for
restricted environments, start at
[`punch-implementation.md`](punch-implementation.md).

## Command map

| Command                                                                                                                                                                                                                         | Purpose                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `doctor`                                                                                                                                                                                                                        | Validate Docker / Python / .env state                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `up [target] [--fresh]`                                                                                                                                                                                                         | Start core/web/viz/admin/obs/full stack                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `down` / `reset`                                                                                                                                                                                                                | Stop (and reset, with explanation)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `restart [target]`                                                                                                                                                                                                              | Stop then up                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| `dev`                                                                                                                                                                                                                           | `docker compose watch` (HMR for bff + web)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `dev:host`                                                                                                                                                                                                                      | `turbo run dev` on host (escape hatch)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `smoke`                                                                                                                                                                                                                         | 24 endpoint checks incl. SSE frame assertion                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| `seed`                                                                                                                                                                                                                          | `prisma db seed`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `status` / `logs` / `open`                                                                                                                                                                                                      | Inspection                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `perf:browser-cart` / `perf:browser-purchase` / `perf:http-purchase` / `perf:http-cart` / `perf:http-orders` / `perf:http-orders-status` / `perf:http-purchase-registered` / `perf:http-auth-login` / `perf:http-me-hot-status` | named k6 YAML jobs in Docker (load from `--quick`, `--baseline` (`spec.k6.baseline`), `--config <load, preset, or path>`, or `--executor` parameters, `default` when none; target via `BASE_URL`; `browser-purchase` mirrors `http-purchase` via a real Chromium browser against the web app; `http-cart` stops before checkout and produces the `carts` dataset with `--produce carts`; `http-orders` requires `carts`; Punch fails it fast when the dataset is missing/empty and offers to delete it once done; `http-orders` and both `http-purchase` variants produce the `orders` dataset with `--produce orders`, which `http-orders-status` consumes to check hot/cold temperature via `EXPECT_TEMPERATURE`; the hot-status load workflow runs `http-purchase-registered --produce owned-orders` → `http-auth-login --produce auth-tokens` (optional `owned-orders`, falls back to the seeded demo users) → `http-me-hot-status`) |
| `perf:workflow <job>[:<load>] ...`                                                                                                                                                                                              | Run jobs in order, each step reading the datasets earlier steps wrote; see [`../performance/orchestrator.md`](../performance/orchestrator.md#workflows-perfworkflow)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `perf:open-report` / `perf:clean`                                                                                                                                                                                               | Manage k6 report artefacts                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `k8s:up [--no-build]` / `k8s:forward` / `k8s:status` / `k8s:down`                                                                                                                                                               | Same core + web + viz stack on minikube; see [`infra/k8s/README.md`](../../infra/k8s/README.md)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `hack {exec,env,sql,trace}`                                                                                                                                                                                                     | Debugging affordances (see below)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |

## `pg hack`

Daily debugging affordances; replace the muscle-memory `docker compose
exec` / `psql` / `curl` incantations.

### `hack exec <svc> [-- cmd args...]`

Drops you into the right shell (probes for `bash`, falls back to `sh`).
With a `--` separator, runs a one-off command.

```bash
./dev hack exec bff                       # interactive shell
./dev hack exec bff -- node --version     # one-off command
./dev hack exec postgres --shell sh       # force a specific shell
```

### `hack env <svc>`

Three-column table: variable, value as printed by `printenv` inside the
container, value in root `.env`. Differences highlighted; container-only
and `.env`-only counted separately. Use this when the answer to "why is
this env var wrong" isn't obvious.

### `hack sql [--query Q | --file F] [--json]`

One-shot psql against the postgres service. With `--json`, wraps the
query in `json_agg(row_to_json(...))` and pretty-prints. No flags →
interactive psql.

```bash
./dev hack sql --query 'SELECT count(*) FROM "Product";'
./dev hack sql --file scripts/fixtures/extra-seed.sql
./dev hack sql --query 'SELECT "productId", name FROM "Product";' --json
```

### `hack trace <METHOD> <path> [--body JSON]`

Generates a W3C `traceparent` header, calls the BFF with it, polls
Tempo (`obs` profile) for the trace, and pretty-prints the span tree.

```bash
./dev up obs                              # one-time per session
./dev hack trace GET /products
./dev hack trace POST /orders --body '{}'
```

Refuses to run if Tempo isn't reachable, with a hint to bring the `obs`
profile up.

## Tests

```bash
pnpm pg:test                          # runs unittest under scripts/pg/tests
cd scripts && python3 -m unittest discover -s pg/tests -p 'test_*.py'
```

CI runs ruff lint + unittest in the `python` job. The lint gate adds import
sorting to ruff's default rules; [`scripts/ruff.toml`](../../scripts/ruff.toml)
keeps `punch` imports after `pg`, because `pg.paths` puts Punch on `sys.path`.
A format check (`ruff format --check scripts/pg`, line length 100) runs after
the lint.
