# UAT R15 visualizer stream proxy design

## Status

Approved by the owner on 2026-12-02 after an LLM council review (option A,
merged only behind the checks below). Fixes
[UAT remediation](../../next-steps/uat-remediation.md) item R15, found in the
[2026-11-29 UAT run](../../uat/web-app-uat-run-2026-11-29.md) (14-3).

## Why

The homepage scene's live stream goes silent behind the web server and never
recovers. The iframe opens `EventSource('/api/bff/visualization/events')`,
and a `next.config.mjs` rewrite proxies it to the BFF. The Next.js 14.2.35
rewrite proxy drops its BFF connection after 30 s without data
(`experimental.proxyTimeout`, default 30000) or when the BFF closes the
stream, and leaves the browser response open. The EventSource never fires
`error`, so `transport.js` never reconnects, and the status line keeps its
last `live (sse)` text. The BFF sends nothing between domain events
([HTTP API reference](../../reference/http-api.md)), so any 30 s without an
order or a cart change silences the scene: a visitor who browses for 30 s
before Place Order sees no falling cup.

Measured with curl against the Compose stack:

| Case | Direct to the BFF | Through the `:3000` rewrite |
|---|---|---|
| BFF restart | Ends after 6.8 s | Open and silent until the client gives up at 60 s |
| 20 s quiet, then a cart add | Frame arrives | Frame arrives |
| 45 s quiet, then a cart add | Frame arrives | No frame; the response stays open |

## Rule

A stream through the web server ends when its BFF stream ends, and stays
open while the BFF stream stays open. The scene's existing reconnect does the
rest.

## Design

- A route handler at `apps/web/app/api/bff/visualization/events/route.ts`
  serves the stream. App routes take precedence over the `afterFiles`
  rewrites, so only this path leaves the rewrite; every other `/api/bff/*`
  path still goes through it.
- The handler fetches `<BFF_INTERNAL_URL>/visualization/events` (default
  `http://localhost:3001`, the value the rewrite uses) with
  `cache: "no-store"` and copies the body through its own stream: when the
  BFF stream ends, the browser stream closes; when the BFF stream fails, the
  browser stream errors.
- Next aborts `request.signal` when the browser connection closes. The
  handler aborts the BFF fetch on that signal and when the response stream is
  cancelled, so no BFF subscriber outlives its browser.
- Response headers: `content-type: text/event-stream` and
  `cache-control: no-cache, no-transform`. The route sets
  `runtime = "nodejs"` and `dynamic = "force-dynamic"`.
- An unreachable BFF gets a 503 and a BFF error status gets a 502. The
  EventSource then errors and the scene polls `GET /visualization`, as it
  does today; a deploy with no BFF gets the 503 at once.
- The logic lives in `apps/web/src/lib/api/sse-proxy.ts`
  (`proxyEventStream(upstreamUrl, request, fetchImpl)`), where Vitest covers
  it; the route file only supplies the URL.
- Node's `fetch` fails a body that sends nothing for 300 s. The browser
  stream then errors, the scene reconnects, and it receives a fresh snapshot.
  Orders placed in the gap still fall, because the rain keeps its seen order
  IDs across reconnects (`apps/visualizer-3d/public/layout/rain-render.js`).

## Spike results

Measured on the built standalone image in Compose, with a throwaway handler
of the same shape:

| Check | Result |
|---|---|
| Route wins over the rewrite | Build lists `ƒ /api/bff/visualization/events`; the response comes from the handler, uncompressed |
| 45 s quiet, then a cart add | Frame arrives |
| BFF restart | Stream ends after 6.3 s (curl exit 18); a new stream gets a frame |
| 20 streams opened, then killed | BFF connections go from 2 to 22, and back to 2 within about 7 s |
| 6 min quiet | Stream ends after 302.6 s (curl exit 18), when Node's `fetch` body timeout fires; a browser would reconnect |
| Other `/api/bff/*` paths | `GET /visualization` and `GET /products` return 200 through the rewrite |

## Testing

- Vitest, `apps/web/src/lib/api/sse-proxy.test.ts`: bytes pass through
  unchanged; a BFF end closes the browser stream; a BFF failure errors it; a
  browser abort and a stream cancel each abort the BFF fetch; an unreachable
  BFF gets a 503; a BFF error status gets a 502; the headers; `no-store`.
- Live checks through `:3000` on the rebuilt image: the spike's checks,
  repeated with the final code.
- Browser: idle 60 s, then Place Order, and the embedded scene draws a
  falling cup (canvas pixel sample); restart the BFF, then Place Order, and
  it draws one again.
- The UAT plan's WEB-UAT-14 waits 35 s before Place Order, so a later run
  catches a regression. `./dev smoke` stays BFF-only: it runs without the
  web container, and its checks finish in seconds.

## Approaches

- **A, a route handler for the stream (chosen).** Fixes the hop that hangs;
  no API change; the scene recovers about 5 s after a BFF restart. Costs one
  route and one module in the web app, and a quiet stream reconnects every
  5 minutes.
- **B, a BFF heartbeat and a watchdog in the scene.** Detects a dead stream
  end to end, behind any proxy. Changes the documented SSE contract, touches
  the BFF and the visualizer, and recovers only when the watchdog fires
  (25 s to 40 s after a restart). Kept as the fallback had the spike failed.
- **C, raise `experimental.proxyTimeout`.** One line; fixes the quiet case
  only, leaves a restart hanging, and lets every proxied BFF call hang
  longer.

## Non-goals

Each has an entry in [SSE liveness follow-ups](../../next-steps/sse-liveness.md):

- End-to-end liveness (a heartbeat and a watchdog), with event IDs and
  resume, alongside the Phase 3 contract work.
- A status line that reports a reconnect or the age of the last frame.
- The visitor's own falling cup sent by the page, independent of the stream.
- The other `/api/bff/*` rewrites, which hang the same way when the BFF dies
  mid-response.
- Removing the handler once the Next.js rewrite proxy ends the browser
  response itself.
