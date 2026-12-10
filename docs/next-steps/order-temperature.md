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

## Hot and cold cups in the scene

Each recent order's cup on the order counter steams while the order is hot
and stops at its `coolsAt`. Behavior and tests:
[expresso-order-counter.md](expresso-order-counter.md#eoc-5-status-partial).
The hero and the rain cups carry no steam: they show an order for under a
second and about four seconds, far shorter than the cool-down window.
