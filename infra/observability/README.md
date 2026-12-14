# Local observability configuration

The [observability pipeline](../../docs/architecture/observability.md) describes signal routing, retention, and Grafana provisioning. The [container map](../../docs/architecture/containers.md#service-inventory) lists service ports.

## Configuration files

- `otel-collector-config.yaml` defines the OTLP receivers and signal pipelines.
- `tempo.yaml`, `prometheus.yaml`, and `loki.yaml` configure the storage services.
- `grafana/` contains data source provisioning and dashboard definitions.

Use [smoke validation](../../docs/local-development.md#3-smoke-validation) to check the local stack.
