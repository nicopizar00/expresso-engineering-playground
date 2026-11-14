# Load profiles

Status: built; verification pending. Named loads, load parameters, baselines,
the `quick` and `baseline` GitHub forms, and Kubernetes support are
implemented in Expresso and Punch. An end-to-end verification run remains.
The k6 option precedence the design depends on is recorded under Evidence.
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
