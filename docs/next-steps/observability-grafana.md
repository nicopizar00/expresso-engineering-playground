# Observability: open follow-ups

> The Tempo + Prometheus + Grafana minimum is **shipped**. Current-state
> topology lives in
> [`../architecture/observability.md`](../architecture/observability.md). This
> file tracks only what is _not yet_ in.

## Open threads

1. **Alerting.** No Prometheus alert rules yet. Reasonable first cuts:
   - 5xx rate on any route (window: 5 min)
   - p95 latency on `POST /orders`
   - SSE consumer drop rate on `/visualization/events`
2. **OpenSearch / OpenTelemetry-native APM.**
3. **Trace-to-profiles correlation.**

## Verification of "shipped" pieces

The shipped minimum (Tempo, Prometheus, Grafana, otel-contrib) is verified by:

```bash
./dev up
./dev hack trace GET /products    # prints span tree from Tempo
open http://localhost:3030/grafana/
```

If any of those break, the regression belongs in
[`../architecture/observability.md`](../architecture/observability.md), not
here.
