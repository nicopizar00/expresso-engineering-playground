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

A placed order's rain cup lands on a floor spot in front of the hero and
steams while the order is hot, then leaves at the order's `coolsAt`
(`apps/visualizer-3d/public/layout/rain-render.js`).

- The visualizer checks the deadline every frame: snapshots follow domain
  events, never the clock, so the steam stops and the cup leaves with no new
  SSE event, also on the first frame after a hidden tab resumes.
- A cold order's cup (an order placed while the page was disconnected, then
  delivered cold) lands and leaves after 0.9 s, without steam.
- The visitor's own cup drops on the Web App's order-placed message, before
  any snapshot carries the order; it steams until a snapshot supplies its
  `coolsAt`.
- Seven floor spots, in two staggered rows that fit the narrow stage, bound
  the cups on the floor. When all are taken, the oldest cup makes room, so
  under load traffic the floor shows the newest orders.
- Orders placed before the page loaded get no cup: the first snapshot only
  seeds the set of orders already seen.
- The hero never steams.
- Gap: `coolsAt` is compared with the browser clock, so a client clock that
  is off by some amount moves the stop by the same amount. The snapshot
  carries no server time to correct it.

Tests: `tests/e2e/tests/visualizer-hot-cups.spec.ts`.
