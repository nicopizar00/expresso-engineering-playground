# SSE liveness

Status: open. The homepage scene's stream ends when its BFF stream ends, so
the scene reconnects after a quiet spell or a BFF restart; the items below
are what that fix deliberately left out.

Spec: [`docs/superpowers/specs/2026-12-02-uat-r15-viz-stream-proxy-design.md`](../superpowers/specs/2026-12-02-uat-r15-viz-stream-proxy-design.md)

Anchors: `git grep -n "TODO(next-steps/sse-liveness)"`

## What shipped

- `GET /api/bff/visualization/events` is served by a route handler
  (`apps/web/app/api/bff/visualization/events/route.ts`) instead of the
  `/api/bff` rewrite. It closes the browser stream when the BFF stream ends,
  errors it when the BFF stream fails, and aborts the BFF request when the
  browser leaves.
- The logic and its tests live in `apps/web/src/lib/api/sse-proxy.ts`.
- WEB-UAT-14 in the [web app UAT plan](../uat/web-app-uat.md) waits 35 s
  after Add before Place Order, which a stream that dies after 30 s quiet
  fails.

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
- **A truthful status line.** The visualizer status keeps its last
  `live (sse)` text while no frames arrive. It should say when it is
  reconnecting, or show the age of the last frame.
- **The visitor's own cup without the stream.** The page already posts the
  Add selection to the scene. Posting the placed order's ID as well, and
  adding it to the rain's seen order IDs, would drop the visitor's own cup
  without waiting for the stream; the stream would carry other visitors'
  orders.
- **The other `/api/bff/*` rewrites.** The rewrite proxy leaves the browser
  response open whenever the BFF connection drops mid-response, not only for
  streams. Ordinary requests finish in well under 30 s, so no case is known;
  a slow or interrupted BFF response would hang the browser request.
- **Remove the route when Next.js fixes the proxy.** On a Next.js upgrade,
  repeat the R15 checks against the plain rewrite (45 s quiet, then a cart
  add; a BFF restart). If the rewrite ends the browser response, delete the
  route and `sse-proxy.ts`.
