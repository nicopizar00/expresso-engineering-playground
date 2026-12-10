# Load profiles

Status: done. Named loads, load parameters, baselines, the `quick` and
`baseline` GitHub forms, Kubernetes support, and the Punch menu load builder
are implemented in Expresso and Punch, and verified locally, on minikube,
from the GitHub forms, and in a terminal (see Menu verification). The k6
option precedence the design depends on and the verification runs are
recorded under Evidence.
Design: [spec](../superpowers/specs/2026-11-13-load-profiles-design.md).
Plan: [plan](../superpowers/plans/2026-11-13-load-profiles.md).

Goal: a Punch job selects a named load (an executor and its parameters) that a
shared k6 function reads, so one script runs under many loads without editing
it. The design depends on three k6 option-precedence behaviours; this thread
records that they hold on the repository images.

## Evidence

Date: 2026-11-13. Images: `grafana/k6:0.54.0` and
`grafana/k6:0.54.0-with-browser`. The probe is a script whose `options` depend
on the `PROBE` environment variable, run with `k6 run -q`; it prints the
iteration count.

| Case         | Invocation                              | Behaviour shown                                                |
| ------------ | --------------------------------------- | -------------------------------------------------------------- |
| `config`     | `PROBE=config`, `--config cfg.json`     | The script declares no options; the config file's load applies |
| `parameters` | `PROBE=parameters`, `--config cfg.json` | Script-declared scenarios win over the config file             |
| `default`    | no `PROBE`, no `--config`               | The script's default scenario applies                          |

`cfg.json` holds one `shared-iterations` scenario with 3 iterations. The
`parameters` case declares `shared-iterations` with 2 iterations; the
`default` case declares `per-vu-iterations` with 1 iteration.

Output, identical on both images:

```text
{"record":"config","iterations":3}
{"record":"parameters","iterations":2}
{"record":"default","iterations":1}
```

All six lines (three per image) matched the expected values.

### Local verification

Date: 2026-11-13, Docker Desktop on macOS, local compose stack (`./dev up web`)
and the minikube profile `mini-commerce`. The k6 images were rebuilt first so
they bundle `loadOptions`. All runs below passed unless stated.

Compose checks:

| Command                                                                                                 | Result                                                                                |
| ------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------- |
| `./dev perf:http-cart`                                                                                  | 1 iteration; `punchLoad.source` is `default`                                          |
| `./dev perf:http-cart --quick`                                                                          | 5 iterations; `punchLoad.source` is `parameters`, `shared-iterations`                 |
| `./dev perf:http-cart --config 5-iterations`                                                            | 5 iterations; `punchLoad.source` is `config`                                          |
| `./dev perf:http-cart --baseline`                                                                       | 241 iterations in 121 s, checks 100%                                                  |
| `./dev perf:browser-cart --quick`                                                                       | Chromium started; 5 iterations, checks 100% (the page logs HTTP 500 resource errors)  |
| `./dev perf:http-orders --executor constant-arrival-rate --rate 1 --duration 30s --pre-allocated-vus 2` | 30 iterations; `punchLoad.scenario` equals the request                                |
| `./dev perf:http-cart --rate 2`                                                                         | Fails before Docker: `--rate requires --executor`                                     |
| `./dev perf:http-cart --executor constant-vus`                                                          | Fails before Docker: `constant-vus requires --duration; it accepts --vus, --duration` |
| `./dev perf:http-cart --quick --baseline`                                                               | Fails before Docker: `argument --baseline: not allowed with argument --quick`         |
| Punch `run smoke --quick`                                                                               | Exit 1 before Docker: a parameters load needs `outputs.summary`                       |
| `...loadOptions()` removed from `http-cart.ts`, image rebuilt, `./dev perf:http-cart --quick`           | Exit 1: the script did not apply the load parameters, no `punchLoad` record           |

The `http-orders` run used carts produced by `http-cart --produce carts --baseline`.
The file `http-cart.ts` was restored with `git checkout` and the image rebuilt;
`git status` showed it clean.

Baselines, one run each (`./dev perf:<job> --baseline`, producers run first
with `--produce`). No baseline JSON or test table value changed.

| Job                        | Result | Key numbers                                                                |
| -------------------------- | ------ | -------------------------------------------------------------------------- |
| `http-cart`                | pass   | 241 iterations, 2 per second, p95 7 ms (three runs, 240 to 241 iterations) |
| `http-orders`              | pass   | 120 iterations, p95 77 ms, checks 100%                                     |
| `http-orders-status`       | pass   | 20 iterations, p95 29 ms                                                   |
| `http-purchase`            | pass   | 695 iterations, p95 47 ms, checks 100%                                     |
| `http-purchase-registered` | pass   | 441 iterations, p95 12 ms, checks 100%                                     |
| `http-auth-login`          | pass   | 121 iterations, p95 96 ms                                                  |
| `http-me-hot-status`       | pass   | 295 iterations, p95 32 ms                                                  |
| `browser-purchase`         | pass   | 52 iterations, checks 100%                                                 |
| `browser-cart`             | pass   | 10 iterations, checks 100%                                                 |

One finding, not a capacity failure: a first `http-orders --baseline` run
exited 99 with 30 of 121 checkouts failing (`checkout 201`). The carts
dataset had already been consumed by an earlier 30-second `http-orders` run,
so its first 30 rows were checked-out carts. After re-producing carts with
`http-cart --produce carts --baseline`, the baseline passed. A consumer rerun
needs a fresh producer run.

Workflow plans (`./dev perf:workflow ... --plan`; no files written):

- `http-cart http-orders:baseline` sizes `http-cart` for 138 iterations on 1 VU.
- `browser-cart:baseline http-orders:baseline` warns that `browser-cart` writes 10 rows and `http-orders` reads 120.
- With `--executor ramping-vus --start-vus 0 --stages 30s:5,1m:5` or `--executor ramping-arrival-rate --stages 1m:2 --pre-allocated-vus 2`, the last step is written `http-orders` with no `:baseline` suffix, because the load flags conflict with a suffix. Both plans succeed with the same 10 against 341 and 10 against 60 row warnings.
- The menu check (`./bin/punch`, one load per executor, save as `custom/<name>.json`) needs a TTY and was not run.

Kubernetes (`./dev k8s:up`, `./dev k8s:perf:up`): `./dev perf:http-purchase --runtime k8s --quick` passed (5 iterations, config `5-iterations`); `--baseline` passed (724 iterations, config `baseline-http-purchase`, checks 100%). The cluster was stopped afterwards with `./dev k8s:down`.

Gates: Punch suite 451 tests OK; Punch `ruff check` and `ruff format --check` clean; `pnpm pg:test` 288 tests OK; `scripts/pg` ruff gates clean; `npm run typecheck && npm test && npm run build` in `tests/performance/k6` pass (34 tests); `./dev perf:forms --check` passes.

### GitHub verification

Date: 2026-11-27, Expresso `9f1c8f3` with Punch `b9c2ffa`. Each form was
dispatched by hand, and every run concluded `success`. Run time is the GitHub
run's wall time, stack start included.

| Form run                                     | Load       | Run time   | GitHub run    |
| -------------------------------------------- | ---------- | ---------- | ------------- |
| `perf-job`: `http-cart`                      | `quick`    | 3 min 8 s  | `46043613294` |
| `perf-job`: `http-cart`                      | `baseline` | 5 min 10 s | `46043623178` |
| `perf-workflow`: `http-cart` → `http-orders` | `quick`    | 3 min 35 s | `46043617654` |
| `perf-workflow`: `http-cart` → `http-orders` | `baseline` | 7 min 12 s | `46043628028` |

### Menu verification

Date: 2026-12-09, Docker Desktop on macOS, local compose stack (`./dev up web`)
with freshly built `bff` and `k6` images. `./bin/punch` ran in a
pseudo-terminal, driven by a script that answered each prompt by its text:
Run job, `http-purchase`, the current target, Options as usual, Build step by
step, one executor, its values, no `orders` data. Every run asked only its
executor's values, passed with checks at 100%, and recorded a
`punchLoad.scenario` equal to the values entered.

| Executor                | Values entered                                                               | Requests | Duration |
| ----------------------- | ---------------------------------------------------------------------------- | -------- | -------- |
| `shared-iterations`     | `vus` 2, `iterations` 4, `maxDuration` 1m                                    | 24       | 2.3 s    |
| `per-vu-iterations`     | `vus` 2, `iterations` 2, `maxDuration` 1m                                    | 24       | 2.3 s    |
| `constant-vus`          | `vus` 1, `duration` 5s                                                       | 30       | 5.5 s    |
| `ramping-vus`           | `startVUs` 0, `stages` 2s:1, 5s:1                                            | 30       | 7.7 s    |
| `constant-arrival-rate` | `duration` 5s, `rate` 1, `timeUnit` 1s, `preAllocatedVUs` 2, `maxVUs` 2      | 36       | 6.1 s    |
| `ramping-arrival-rate`  | `stages` 5s:1, `startRate` 1, `timeUnit` 1s, `preAllocatedVUs` 2, `maxVUs` 2 | 30       | 6.1 s    |

The `constant-arrival-rate` run was saved as `custom/menu-check.json`, which
held that scenario under `scenarios.default`.
`./dev perf:http-purchase --config custom/menu-check.json` then passed:
`punchLoad.source` `config`, 6 complete iterations, 36 requests, checks at
100%. The file was deleted afterwards.

Found during the check:

- `./bin/punch` failed with "Automatic install failed" after a Homebrew
  upgrade removed the Python 3.14 that `.cache/punch-venv` was built on. The
  venv's `bin/python3` was a dangling link, `python3 -m venv` keeps an
  existing link, and the dependency probe fell through to the host Python,
  whose pip refuses installs. The launcher creates the venv with `--clear`;
  `scripts/pg/tests/test_punch_wrapper.py` covers the dangling link.
- `./dev perf:*` needs PyYAML, which the host Python 3.15 lacks; the run used
  the activated `.cache/punch-venv`, as
  [`orchestrator.md`](../performance/orchestrator.md) sets up. The Python
  environment question is open in [perf-run-ux.md](perf-run-ux.md).
