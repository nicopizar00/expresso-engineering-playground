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

Only the top cup of each column steams, and only while its order is hot
by the browser clock. Landed cups stay for the life of the page.
[Catalog cup and order stack](catalog-cup-and-order-stack.md) ·
[Cup spec amendment](../specs/synchronized-single-cup-order-visualizer-and-live-rain.md#amendment-2026-12-13)

A cold snapshot caps the order's steam deadline at the earlier of its
`coolsAt` and the browser time when the snapshot arrives. This keeps a
newly observed cold order from steaming at the top of its column when
the server clock is ahead. For an existing cup, a cold snapshot can only
move the known deadline earlier. It preserves the known deadline if the
snapshot's deadline is equal or later, even across repeated cold updates.

A client clock offset can shift when steam stops because the visualizer
compares `coolsAt` with the browser clock. The snapshot carries no server
time to correct the offset.
[Stack renderer](../../apps/visualizer-3d/public/layout/stack-render.js)
