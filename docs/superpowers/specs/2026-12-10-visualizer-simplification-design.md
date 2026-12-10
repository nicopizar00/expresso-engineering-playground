# Visualizer simplification design

## Status

Approved 2026-12-10. The owner delegated every decision in this round to a
review council; the decisions below are its rulings.

## Outcome

The architecture stays; the behaviour inside it gets smaller. The hero cup
stands still and disappears when Place Order succeeds. Every placed order,
the visitor's included, reaches the scene the same way: through the scene
snapshots. A rain cup steams while its order is hot, stays 0.9 s more
without steam, then vanishes. Code that serves none of this goes, and later
commits can bring pieces back.

## Why

The owner asked for a simpler scene and web display:

- no movement of the purchased cup toward the camera;
- rain cups that do not tell the visitor's order apart from anyone else's;
- cups that keep showing the hot status (steam), then stay a short time
  more;
- nothing else that is not required for that.

## Architecture verdict

Keep:

- the static Three.js app served by nginx on port 3002, embedded through
  the web app's `/viz` proxy in an iframe, with `postMessage` carrying only
  the selection and a readiness handshake;
- the BFF snapshot (`GET /visualization`), the SSE stream
  (`GET /visualization/events`), and the web app's stream route
  (`apps/web/app/api/bff/visualization/events/route.ts`), which ends the
  browser stream when the BFF stream ends;
- polling every 2 s while SSE is down, and an SSE retry every 5 s;
- the scene payload as it is. `scripts/pg/smoke.py` asserts its keys, and
  the k6 `http-orders` and `http-purchase` scenarios read
  `scene.recentOrders`, so unused fields stay this round and those checks
  stay untouched.

Retire: the BFF `ActiveSelection` and `revision` projection that CUP-003 and
CUP-004 of the
[proposed spec](../../specs/synchronized-single-cup-order-visualizer-and-live-rain.md)
describe. It was never built; the selection stays web app state.

Moving Three.js into the Next.js app was weighed and rejected: it changes
standalone access and deployment to clean up behaviour.

## Goals

- The hero is a still cup while the cart holds the cup, and gone on the
  render after Place Order succeeds.
- One rain path for all orders: web app, k6, any API client.
- Steam while hot, a 0.9 s linger after cooling, then removal, with no new
  stream event needed.
- The embed reports Ready when the scene is actually running, also when the
  iframe loads before React hydrates.

## Non-goals

- No change to the BFF scene contract, the endpoints, or the polling and
  retry intervals.
- No heartbeat or stream watchdog (stays in
  [SSE liveness](../../next-steps/sse-liveness.md)).
- No new scene objects.

## Anti-goals

- Any motion of the hero toward the camera.
- Any treatment that marks the visitor's own cup.
- A cup that disappears while its order is still hot, except when the floor
  is full and the cup is the oldest.

## Design

### Hero

- The web app sends `expresso:visualizer-selection` with
  `{ productId, product? }` while the cart holds the cup, and `null`
  otherwise. The selection has no `phase` and no `orderId`.
- The scene shows one cup for a drink selection, and no hero for any other
  category or a malformed selection. It rebuilds the cup only when the
  product's asset settings change.
- The cup stands still: no idle spin, no spawn pop, no depth easing.
- When checkout succeeds, the cart provider empties its cached cart if the
  cached `cartId` is still the submitted one, then refetches. The selection
  turns `null` on the same render, so the hero goes without waiting for the
  refetch, and a late checkout response cannot clear a newer cart.
- `page.tsx` keeps `placedOrderId` for the order detail banner and drops
  `justPlacedOrderId` with its 1 s timer.

### Rain

- Cups come only from snapshots, SSE or polling. The first snapshot after a
  page load seeds the set of orders already seen and spawns nothing; later
  snapshots queue every unseen order, oldest first.
- The `expresso:visualizer-order-placed` message, the scene's
  `noteOrderPlaced`, and `apps/web/src/lib/visualizer/order-placed.ts` with
  its test are removed. The visitor's cup waits for the stream like any
  other.
- A cup falls to a free floor spot (seven spots, as now) and steams while
  the browser clock is before the order's `coolsAt`.
- Linger: the cup leaves 0.9 s after the later of its landing and its
  order's `coolsAt`, on the first frame at or after that moment, and is
  disposed at once. Both times are read on the browser clock. A tab that
  resumes after that moment removes the cup on its first frame. An order
  that is cold on arrival falls without steam and stays 0.9 s after
  landing. A later snapshot that reports the order `cold` keeps the
  `coolsAt` already known.
- When all spots are taken, the oldest cup makes room, steaming or not.
- The queue of cups waiting to spawn holds at most ten; on overflow the
  oldest waiting order is dropped, so a burst shows its newest orders.

### Transport

- Once a valid SSE snapshot has arrived, a poll response that was already
  in flight is discarded instead of rendered, so a stale snapshot cannot
  overwrite product data or cooling deadlines.
- A failed first fetch leaves the rain baseline unset; the first real
  snapshot, from SSE or polling, seeds it.

### Embed readiness

- The scene answers an `expresso:visualizer-ping` from its parent with
  `expresso:visualizer-ready`, and still posts `ready` once at boot.
- While the embed is loading, the web app pings the iframe every 500 ms. The
  first valid `ready` (same origin, from the current iframe's window) sets
  the badge to **Ready** and replays the selection. Ready certifies that the
  renderer started; it says nothing about the order feed.
- The badge's test ID stays `visualizer-status`. The k6 `browser-purchase`
  scenario expects `Ready` and its check comment says what Ready means.
- Iframe `onLoad` no longer sets the badge. The 12 s timeout to the error
  state stays.

### Removed with no replacement

- The offline fallback scene (`fallback.js`) and the "Sample scene" label.
  An unreachable BFF on first load shows an empty stage and the status
  `offline`.
- The non-drink cube, `STATUS_COLORS`, and `desaturateHex`.
- Object counts in the status line: `live (sse)`, `live`, `polling…`,
  `error · <reason>`, `offline`.

### Kept on purpose

Standalone status line and Reload button (the standalone page's only
recovery control), polling and SSE retry, the seven floor spots, order
deduplication, cup assets and their catalog overrides, PS1 materials.

## Approaches considered

- **Simplify inside the current boundary (chosen).** Removes behaviour, not
  structure. Smoke, k6, and deployment stay untouched.
- **Move the renderer into the Next.js app.** Drops the iframe and the
  message bridge, but changes the standalone page, the container, and the
  `/viz` proxy for a behaviour cleanup.
- **Also trim the scene contract.** Removes unused fields, but breaks the
  smoke check and the k6 scenarios for no visible change.

Linger lengths of 0.9 s and 1.2 s were weighed; 0.9 s reuses the existing
settle time.

## Constraints and known limits

- Orders placed before the page loaded, orders placed while the page boots
  that first appear in the baseline snapshot, and orders pushed out of the
  ten-order window between two snapshots get no cup. This holds for every
  order, the visitor's included.
- The hero can leave before or after the visitor's rain cup appears; the
  two are not correlated.
- `coolsAt` is compared with the browser clock.
- An open but silent stream is still not detected (see SSE liveness).

## Tests

- `tests/e2e/tests/visualizer-hot-cups.spec.ts`: keep hot landing, the
  hero never steaming, and the floor layout; delete the visitor's own cup
  case; pin the linger under a controlled clock for an already-landed cup:
  steam off at `coolsAt`, cup present at +899 ms, gone on the first frame
  at or after +900 ms, with no new event; pin the cold arrival against its
  landing, a later `cold` snapshot that keeps the known `coolsAt`, and a tab
  that resumes after the linger has expired.
- `tests/e2e/tests/visualizer-interaction.spec.ts`: rewrite checkout motion
  and the cached-product case as a still hero that disappears on checkout
  while the cart refetch is held open; replace the local drop, reload, and
  distant-stack cases with snapshot-only delivery, baseline and reconnect
  deduplication, and the spot cap; delete the malformed order-placed and
  sample-label cases; keep selection replay with geometry overrides, failed
  checkout, and the stale-selection case.
- Transport: a poll that completes after SSE has taken over is not
  rendered; a stream that ends starts polling.
- A regression test for readiness: the iframe loads before hydration and
  the badge still reaches Ready without a reload.
- Vitest for any pure helper the web side gains (cart clearing, message
  validation).
- Both e2e specs run explicitly: CI's e2e job does not run them.

## Documents to align

The proposed spec (CUP-003 to CUP-006, amended in place),
`apps/visualizer-3d/README.md`, `docs/next-steps/order-temperature.md`,
`docs/next-steps/expresso-order-counter.md`,
`docs/next-steps/visualizer-reactivity.md`,
`docs/next-steps/sse-liveness.md`, `docs/architecture/processes.md`,
`docs/architecture/web-entry-point.md`, the badge and WEB-UAT-14 text in
`docs/uat/web-app-uat.md`, and the next-steps index. A new
`docs/next-steps/visualizer-simplification.md` records what shipped, links
this design, and links the designs it supersedes (the visitor's own cup and
the sample scene label in
[2026-12-06-sse-liveness-own-cup-design.md](2026-12-06-sse-liveness-own-cup-design.md)).
Past UAT run records stay as written.

## Delivery

On `feat/visualizer-fallen-cup-steam`, in three slices:

1. Readiness handshake, the Ready badge, and its hydration regression test.
2. Hero dismissal on checkout and snapshot-only rain, with their tests.
3. Linger, transport takeover, scene pruning, and the documents.

Both Playwright specs run explicitly after each slice.

## Left to the builder

- Whether `objects/scene-meshes.js` survives or folds into `layout/render.js`.
- Whether the hero render and the rain tick share one animation loop.
- How the e2e tests control time for the linger checks.
- Helper names and file placement on the web side.
