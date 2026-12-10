# Order Temperature

Status: open (core shipped 2026-10-04; one follow-up below).

Spec: [`docs/superpowers/specs/2026-10-04-order-temperature-punch-data-design.md`](../superpowers/specs/2026-10-04-order-temperature-punch-data-design.md)

## What shipped

An order is "served" at checkout (`placedAt`). It reports `hot` until
`ORDER_COOL_DOWN_SECONDS` (default 300) have passed, then `cold`. The value
is derived on every read — never stored, no scheduler.

- **BFF:** `GET /orders/:id/status` reads Postgres directly (bypassing the
  in-memory order cache) and returns `status`, `temperature`, `placedAt`,
  `coolsAt`, `checkedAt`. `GET /orders` and `GET /orders/:id` also carry
  `temperature` + `coolsAt`. An invalid `ORDER_COOL_DOWN_SECONDS` aborts
  startup.
- **Web:** hot/cold badge in the orders list and detail; the detail view
  refetches once at `coolsAt` so the badge flips live.
- **Perf:** `http-orders-status` consumes the `orders` dataset produced by
  `http-orders`, `http-purchase`, and `browser-purchase`
  (`--produce orders`); `EXPECT_TEMPERATURE=auto|hot|cold` selects the check.
- **Smoke:** `./dev smoke` checks the typed status shape.

## Open follow-ups

- An `http-orders-status-browser` scenario (reads the badge through the web app).

## Hot and cold cups belong to the order counter

The visualizer shows hot and cold cups once the counter scene keeps
recent-order cups on screen; its acceptance criteria live in
[expresso-order-counter.md](expresso-order-counter.md) (EOC-5). Today the
scene draws no order long enough to cool: the cart hero shows a placed order
for 1 s, and a rain cup is removed 0.9 s after it lands, so every order on
screen is hot. Anchor: `TODO(next-steps/expresso-order-counter)` in
`toSceneOrder` of `apps/bff/src/modules/visualization/visualization.service.ts`.
