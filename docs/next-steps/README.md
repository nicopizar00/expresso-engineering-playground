# Next Steps

Open threads of work. Each file is self-contained: a future session can read
one and pick up the thread. Source anchors are `TODO(next-steps/<topic>)`
comments; a topic is done when its anchors are gone:

```bash
git grep -n "TODO(next-steps/"
```

## Open threads (priority order)

1. **[UAT remediation](uat-remediation.md)**: R6 to R13 are done, and the
   rewritten UAT plan ran on 2026-11-29; remaining: falling cups on the
   homepage after a BFF restart (R15), small UI defects (R16), and the Demo
   Mode fixture (R14).
2. **[Expresso Order Counter](expresso-order-counter.md)** — evolve the
   visualizer into a coffee-shop order-counter scene with semantic data,
   recent-order focus, and aggregate history.
3. **[Order Temperature](order-temperature.md)** — hot/cold shipped in BFF,
   web, smoke, and k6; remaining: hot vs cold cups in the visualizer.
4. **[Login and Order Ownership](login.md)** — core shipped 2026-10-05;
   remaining: rate limiting, CSRF token, profile edit / password reset,
   session sweep, authenticated k6 scenarios.
5. **[Hot Coffee Banner](hot-status.md)** — polled banner shipped 2026-10-05;
   SSE push is a follow-up.
6. **[Observability follow-ups](observability-grafana.md)** — Loki, BFF
   metrics reader, alert rules.
7. **[Punch on Kubernetes](punch-k8s.md)** — POC shipped (Argo Workflows +
   Argo CD, local S3/ECR stand-ins); next: templates ready for Punch workflows, then the
   `perf-job`/`perf-workflow` GitHub workflows against real AWS.
8. **[Running Punch jobs and workflows on Expresso](perf-run-ux.md)**: single
   jobs and Punch workflows run locally and from the `perf-job` and
   `perf-workflow` GitHub forms (verified on GitHub); next: settle the open
   questions so a person can run a job or a workflow from one page.
9. **[Load profiles](load-profiles.md)**: named loads, load parameters, and
   baselines for Punch jobs, verified locally, on minikube, and from the
   GitHub forms; remaining: the Punch menu load builder check, which needs a
   TTY.
10. **[Orders scaling](orders-scaling.md)**: every orders list is bounded;
    the BFF's in-memory order cache and the load-test orders that fill it are
    not.
11. **[Stage narrow layout](stage-narrow-layout.md)**: the homepage fits
    phones and tablets; remaining: checkout in the cart drawer on phones,
    camera framing for the band, and scene cost on low-end phones.
12. **[SSE liveness](sse-liveness.md)**: the homepage scene's stream ends
    with its BFF stream, so the scene reconnects; remaining: a heartbeat and
    watchdog with the Phase 3 contract work, a truthful status line, and
    removing the stream route once Next.js fixes its rewrite proxy.

## Done

| Iteration                                    | Record                                                                           |
| -------------------------------------------- | -------------------------------------------------------------------------------- |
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
