# Punch Integration and Documentation Index

Punch (`vendor/punch/`) is the performance-job engine behind `./dev perf:*`.
This page owns only the Expresso ↔ Punch boundary and indexes Punch's own docs;
it never restates Punch's contracts.

## Punch documentation index

Punch also ships a Kubernetes runtime (the Orchestrator to Kubernetes,
Kubernetes runtime, and ADR 0006 rows); Expresso does not use it
([ADR 0005](../adr/0005-retire-kubernetes-runtime.md)).

| Read                                                                                                                                       | For                                                                                                                            |
| ------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------ |
| [Reference Architecture and Implementation Guide](../../vendor/punch/docs/architecture/reference-architecture-and-implementation-guide.md) | Punch's intent, the solution, the path from a laptop to GitHub Actions, the job-terms migration, and how to reproduce its core |
| [Architectural Boundaries](../../vendor/punch/docs/architecture/punch-boundaries.md)                                                       | Punch's layer ownership map                                                                                                    |
| [README](../../vendor/punch/README.md)                                                                                                     | `punch run` / `punch menu` usage and flags                                                                                     |
| [Orchestrator to Kubernetes](../../vendor/punch/docs/architecture/orchestrator-to-kubernetes.md)                                           | Each `punch run` step on Argo Workflows and the target GitHub Actions design                                                   |
| [Kubernetes runtime](../../vendor/punch/k8s/README.md)                                                                                     | `punch-k6-run` WorkflowTemplate contract and consumer setup                                                                    |
| [ADR 0006](../../vendor/punch/docs/decisions/0006-kubernetes-runtime.md)                                                                   | Why the second runtime is Argo Workflows and Python-free                                                                       |
| [ADR 0007](../../vendor/punch/docs/decisions/0007-job-terminology.md)                                                                      | Why the YAML unit is a Punch job and a sequence of jobs a Punch workflow                                                       |
| [Job Validation](../../vendor/punch/docs/jobs/validation.md)                                                                               | Run evidence contract (`reports/state/punch-run.json`)                                                                         |
| [Spec: native k6 config](../../vendor/punch/docs/specs/spec-native-k6-config.md)                                                           | Preset and JSON loads via `k6 run --config`                                                                                    |
| [ADR 0008](../../vendor/punch/docs/decisions/0008-load-parameters.md)                                                                      | Named loads, load parameters, and the `PUNCH_LOAD*` variables beside k6 options JSON                                           |
| [Spec: consumer/producer switch](../../vendor/punch/docs/specs/spec-consumer-producer-switch.md)                                           | Data-source pickers and producer switching                                                                                     |
| [Spec: target data sizing](../../vendor/punch/docs/specs/spec-target-data-sizing.md)                                                       | `spec.sizing` and `--size-for`                                                                                                 |

Expresso-side operation (jobs, datasets, presets, CI gate):
[`../performance/orchestrator.md`](../performance/orchestrator.md).

## Integration view

```mermaid
flowchart LR
  User["Developer or CI"] --> Dev["./dev perf:* or pnpm pg:*"]
  Dev --> CLI["scripts/pg CLI"]
  CLI --> Registry["scripts/pg/jobs.py"]
  Registry --> Adapter["scripts/pg/k6runner.py"]
  Adapter --> Engine["Punch engine (vendor/punch/src/punch)"]
  Engine --> Compose["infra/docker/compose.performance.yaml (k6)"]
  Compose --> Artifacts["tests/performance/k6/reports"]
```

| Owner    | Owns                                                              | Where                                  |
| -------- | ----------------------------------------------------------------- | -------------------------------------- |
| Expresso | `perf:*` command names, job inventory, target ports, report paths | `scripts/pg/`, `tests/performance/k6/` |
| Punch    | Loading, catalog, data planning, sizing, command build, execution | `vendor/punch/src/punch/`              |
| Authors  | Scenario logic, thresholds, summary output, `[DATA]` tags         | k6 TypeScript + job YAML               |
| Runtime  | Isolation, networking, exit status                                | Docker Compose + k6                    |

`k6runner.py` imports Punch's public functions instead of reimplementing them,
then maps Punch's typed result to `./dev` output and exit codes.

## Integration invariants

- One `perf:*` command → one job → at most one Compose run.
- Command names live in the Expresso registry, not in Punch.
- Job YAML, its baseline JSON, and the load flags are the only source of execution facts.
- The adapter reads Punch's typed result, never its terminal output.
- Data and sizing policy stay in Punch; repository paths and UX stay here.
- A `vendor/punch` pointer bump must reference a commit already on Punch's
  remote, or CI checkout fails.

## Change guide

| Change                                  | Owner                   | Validate with                             |
| --------------------------------------- | ----------------------- | ----------------------------------------- |
| Add or rename a `perf:*` command        | `scripts/pg/jobs.py`    | `pnpm pg:test`                            |
| Add a job or options preset             | `tests/performance/k6/` | `pnpm pg:test` (job + catalog tests)      |
| Change schema, data exchange, or sizing | Punch                   | Punch tests, then `pnpm pg:test`          |
| Change the k6 Compose service or mounts | `infra/docker/` + job   | Command contract tests + one `perf:*` run |

Engine facts: Punch source and tests. Integration facts:
[`k6runner.py`](../../scripts/pg/k6runner.py) and
[`test_k6_jobs.py`](../../scripts/pg/tests/test_k6_jobs.py).
