# Observability follow-ups

See the [observability pipeline](../architecture/observability.md) for the local stack.

## Open threads

1. **Alerting.** No Prometheus alert rules yet. Reasonable first cuts:
   - 5xx rate on any route (window: 5 min)
   - p95 latency on `POST /orders`
   - SSE consumer drop rate on `/visualization/events`
2. **OpenSearch / OpenTelemetry-native APM.** Evaluate APM integration.
3. **Trace-to-log and trace-to-profiles correlation.** Evaluate trace-to-profiles integration. See the [Grafana data sources](../architecture/observability.md#grafana) for trace-to-log links.

## Verification

See [smoke validation](../local-development.md#3-smoke-validation) for stack checks and [trace inspection](../architecture/observability.md#dev-hack-trace) for span trees.
