# SSE liveness

Status: open. The homepage scene's stream ends when its BFF stream ends, so
the scene reconnects after a quiet spell or a BFF restart; the items below
are what that fix deliberately left out.

Specs: [`docs/superpowers/specs/2026-12-02-uat-r15-viz-stream-proxy-design.md`](../superpowers/specs/2026-12-02-uat-r15-viz-stream-proxy-design.md),
[`docs/superpowers/specs/2026-12-06-sse-liveness-own-cup-design.md`](../superpowers/specs/2026-12-06-sse-liveness-own-cup-design.md)

Anchors: `git grep -n "TODO(next-steps/sse-liveness)"`

## What shipped

- `GET /api/bff/visualization/events` is served by a route handler
  (`apps/web/app/api/bff/visualization/events/route.ts`) instead of the
  `/api/bff` rewrite. It closes the browser stream when the BFF stream ends,
  errors it when the BFF stream fails, and aborts the BFF request when the
  browser leaves.
- The logic and its tests live in `apps/web/src/lib/api/sse-proxy.ts`.
- The visitor's own cup drops without the stream. When Place Order
  succeeds, `VisualizerEmbed` posts `expresso:visualizer-order-placed` with
  the order ID into the scene once (`apps/web/src/lib/visualizer/order-placed.ts`
  decides when), and the rain renderer drops the cup unless it has seen the
  ID. A stream frame can leave the order out: the BFF coalesces changes for
  50 ms and lists only the 10 newest orders.
- While the scene draws its offline fallback scene, a label over the stage
  reads "Sample scene · live data unavailable", in the embedded and the
  standalone scene.
- WEB-UAT-14 in the [web app UAT plan](../uat/web-app-uat.md) checks the
  stream itself: after 35 s quiet, an order placed in a second browser
  window drops a cup in the first window's embedded scene, which a stream
  that dies after 30 s quiet fails.

## Open follow-ups

- **End-to-end liveness.** Silence on the stream still means either "no
  domain events" or "a hop dropped the connection"; the browser cannot tell
  them apart. A BFF heartbeat (a named event every 10 s to 15 s) and a
  watchdog in `apps/visualizer-3d/public/transport.js` (reconnect after
  25 s to 40 s without a frame) would detect a dead stream behind any proxy.
  It changes the SSE contract in the
  [HTTP API reference](../reference/http-api.md), so it belongs with the
  Phase 3 contract work, together with event IDs and `Last-Event-ID`
  resume. Trigger: the first proxy between the browser and the BFF that is
  not the web app, such as an ingress or the Phase 3 broker gateway.
  The visitor's own cup no longer shows that the stream is alive, so
  detecting a dead stream belongs to this item. Ideas that only make sense
  next to a heartbeat:
  - The age of the last frame in the status line. Without a heartbeat, a
    healthy quiet stream reads as stale.
  - An order-echo probe: reconnect when the stream has not carried the
    visitor's order within a few seconds. Under a checkout burst the stream
    can leave the order out, so the probe needs the heartbeat to tell the
    two apart.
  - An order-to-scene timing metric for the k6 `browser-purchase` scenario.
- **The other `/api/bff/*` rewrites.** The rewrite proxy leaves the browser
  response open whenever the BFF connection drops mid-response, not only for
  streams. Ordinary requests finish in well under 30 s, so no case is known;
  a slow or interrupted BFF response would hang the browser request.
- **Remove the route when Next.js fixes the proxy.** On a Next.js upgrade,
  repeat the R15 checks against the plain rewrite (45 s quiet, then a cart
  add; a BFF restart). If the rewrite ends the browser response, delete the
  route and `sse-proxy.ts`.
