# apps/web

Next.js web application for the mini-commerce engineering playground.

## Responsibility

- Storefront and order workspace with Grafana dashboards.
- Consumes the BFF in [`apps/bff`](../bff/README.md).
- Consumes canonical HTTP wire types from `@mini-commerce/contracts` through
  the centralized `src/lib/api/expresso-api.ts` client.

## Status

The workspace at `/` contains Catalog, Orders, Health, and Load tests. See [workspace routing](../../docs/architecture/web-entry-point.md#workspace-routing) for dashboard access and [Demo Mode](../../docs/architecture/web-entry-point.md#demo-mode-and-service-failures) for scenarios.

## Run locally

```bash
pnpm pg:dev
```

Then open http://localhost:3000.

## Data boundaries

- Real mode reads and mutates data through the BFF only.
- Catalog and orders persist through the BFF; cart resets when the BFF process
  restarts.
- Demo mode is browser-local validation data and must not be presented as
  persisted or live service state.
- Health and Load tests read Grafana through the same-origin `/grafana` proxy.

## Next iteration TODOs

- [ ] Add `vitest` for component tests.
- [ ] Wire OpenTelemetry browser instrumentation placeholder.
