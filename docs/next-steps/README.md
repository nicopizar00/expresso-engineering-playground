# Next Steps

Open threads of work. Each file is self-contained: a future session can read
one and pick up the thread. Source anchors are `TODO(next-steps/<topic>)`
comments; a topic is done when its anchors are gone:

```bash
git grep -n "TODO(next-steps/"
```

## Open threads (priority order)

1. **[Expresso Order Counter](expresso-order-counter.md)** — evolve the
   visualizer into a coffee-shop order-counter scene with semantic data,
   recent-order focus, and aggregate history.
2. **[Order Temperature](order-temperature.md)** — hot/cold shipped in BFF,
   web, smoke, k6, and the scene (a placed order's cup steams on the floor
   until it cools); remaining: an `http-orders-status-browser` k6 scenario.
3. **[Login and Order Ownership](login.md)** — core shipped 2026-10-05;
   remaining: rate limiting, CSRF token, profile edit / password reset,
   session sweep, authenticated k6 scenarios.
4. **[Hot Coffee Banner](hot-status.md)** — polled banner shipped 2026-10-05;
   SSE push is a follow-up.
5. **[Observability follow-ups](observability-grafana.md)** — Loki, BFF
   metrics reader, alert rules.
6. **[Punch on Kubernetes](punch-k8s.md)** — POC shipped (Argo Workflows +
   Argo CD, local S3/ECR stand-ins); next: templates ready for Punch workflows, then the
   `perf-job`/`perf-workflow` GitHub workflows against real AWS.
7. **[Running Punch jobs and workflows on Expresso](perf-run-ux.md)**: single
   jobs and Punch workflows run locally and from the `perf-job` and
   `perf-workflow` GitHub forms (verified on GitHub); next: settle the open
   questions so a person can run a job or a workflow from one page.
8. **[Orders scaling](orders-scaling.md)**: every orders list is bounded;
   the BFF's in-memory order cache and the load-test orders that fill it are
   not.
9. **[Stage narrow layout](stage-narrow-layout.md)**: the homepage fits
   phones and tablets; remaining: checkout in the cart drawer on phones,
   camera framing for the band, and scene cost on low-end phones.
10. **[SSE liveness](sse-liveness.md)**: the homepage scene's stream ends
    with its BFF stream, so the scene reconnects; remaining: a heartbeat and
    watchdog with the Phase 3 contract work, and removing the stream route
    once Next.js fixes its rewrite proxy.

## Done

| Iteration                                    | Record                                                                           |
| -------------------------------------------- | -------------------------------------------------------------------------------- |
| Visualizer surface parity (2026-12-12)       | [visualizer-surface-parity.md](visualizer-surface-parity.md)                     |
| Visualizer simplification (2026-12-10)       | [visualizer-simplification.md](visualizer-simplification.md)                     |
| Load profiles (2026-12-09)                   | [load-profiles.md](load-profiles.md)                                             |
| UAT remediation R1 to R16 (2026-12-06)       | [uat-remediation.md](uat-remediation.md)                                         |
| PS1 Espresso Cup, fixed camera (2026-10-10)  | [ps1-espresso-cup.md](ps1-espresso-cup.md)                                       |
| Sizing time-based targets (2026-10-09)       | [sizing-duration-targets.md](sizing-duration-targets.md)                         |
| Simplify orders (2026-10-05)                 | [simplify-orders.md](simplify-orders.md)                                         |
| Geometry DB params (`AssetConfig`)           | [geometry-db-params.md](geometry-db-params.md)                                   |
| Visualizer reactivity (SSE + polling)        | [visualizer-reactivity.md](visualizer-reactivity.md)                             |
| Observability minimum (Tempo/Prom/Grafana)   | [../architecture/observability.md](../architecture/observability.md)             |
| Python orchestrator (`./dev`, `pg hack`)     | [../architecture/orchestrator-python.md](../architecture/orchestrator-python.md) |
| Unified web entry point (`/api/bff`, `/viz`) | [../architecture/web-entry-point.md](../architecture/web-entry-point.md)         |
| k6 jobs (`./dev perf:*`)                     | [../performance/orchestrator.md](../performance/orchestrator.md)                 |
| OpenTelemetry SDK, orders persistence        | [../architecture/bff-modules.md](../architecture/bff-modules.md)                 |
