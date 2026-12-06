# SSE liveness: the visitor's own cup and the sample scene label

## Status

Approved by the owner on 2026-12-06 after an LLM council review. Covers two
items of
[SSE liveness follow-ups](../../next-steps/sse-liveness.md): "the visitor's
own cup without the stream" and "a truthful status line".

## Why

The visitor's own falling cup depends on the scene stream carrying their
order, and the stream can leave it out. The BFF coalesces domain changes for
50 ms before it sends a frame
(`apps/bff/src/modules/visualization/visualization.controller.ts`), and each
frame lists only the 10 newest orders (`RECENT_ORDER_WINDOW` in
`visualization.service.ts`). During a burst of checkouts, such as a
performance run, a frame can arrive with more than 10 newer orders, and the
visitor's order is in no frame. The page already knows the order ID the
moment Place Order succeeds.

The scene's status needs no new words. In the standalone view the status
line already moves from `live (sse)` to `polling…` on a stream error, and
at its default address (`NEXT_PUBLIC_VISUALIZER_URL`,
`http://localhost:3002`) that view talks to the BFF directly, so it cannot
meet the proxy fault that started this thread. On the homepage the status line is hidden, a BFF that
dies after the page loaded shows "API Offline" in the header health badge,
and the remaining false signal is the offline fallback scene: when the
first fetch fails, the embedded scene draws mock objects with nothing saying
so.

## Design

### The visitor's own cup

- `VisualizerEmbed` posts `{ type: "expresso:visualizer-order-placed",
  orderId }` into the iframe once per placed order: when its
  `justPlacedOrderId` prop changes to an ID it has not sent before. Loading
  the iframe, the iframe's ready ping, and a selection change never send it.
  The decision lives in a pure helper with Vitest tests.
- `scene.js` accepts the message behind the same checks as the selection
  message (an embedded page, the parent as source, the same origin), checks
  that `orderId` is a non-empty string, and calls the rain renderer inside a
  `try`, as it does for scene snapshots.
- The rain renderer (`layout/rain-render.js`) gets
  `noteOrderPlaced(orderId)`: an ID already in `seenOrderIds` does nothing;
  otherwise the ID is remembered and a cup is queued. A later snapshot with
  the same ID is skipped by the existing check. The order of arrival does not
  matter: an ID noted before the first snapshot sits in the set that snapshot
  seeds, so no second cup falls.
- A one-line comment at both senders in `VisualizerEmbed` says why there are
  two messages: the selection is state and is replayed; the placed order is
  an event and is sent once.
- The rain comment that says the baseline re-seeds on reconnect is corrected:
  the baseline is seeded once per page load.
- Demo Mode orders drop a cup too, as the foreground cup already moves for
  them. Their IDs never reach the stream.
- A message sent before the iframe has loaded is lost; the stream drops that
  cup when a frame carries the order.

### The sample scene label

- While the scene shows the offline fallback scene (`FALLBACK_SCENE`), a
  label over the stage reads "Sample scene · live data unavailable". It
  hides when the scene draws a real snapshot. `scene.js` already tells the
  two apart by identity when it feeds the rain.
- The label shows in the embedded and the standalone scene: one rule, and
  plain words help the standalone viewer too (my call).
- The visualizer changes alone. The header badge keeps "Connected" (the
  iframe loaded), so the k6 `browser-purchase` check and WEB-UAT-13 stay as
  they are.

### Docs

- [SSE liveness follow-ups](../../next-steps/sse-liveness.md): both items
  move to "What shipped". The end-to-end liveness item gains the ideas this
  design leaves out (a last-frame age, an order-echo probe, an
  order-to-scene timing metric) and a note: the visitor's own cup no longer
  shows that the stream is alive; detecting a dead stream belongs to the
  heartbeat.
- WEB-UAT-14 keeps its 35 s quiet spell before Place Order, then adds a check
  that only the stream can pass: after another 35 s quiet, an order placed
  in a second browser window drops a cup in the first window's embedded
  scene.
- The status comment in `apps/visualizer-3d/public/index.html` names the
  label, and the selection bridge comment in `scene.js` names the new
  message.

## Approaches

Own cup:

- **A one-time message from the page (chosen).** The cup drops as soon as
  the order is placed, with or without the stream. Costs one message type
  and a helper. The visitor's own cup stops showing that the stream works.
- **Reuse the selection message**, which already carries `orderId` in its
  `ordered` phase. It is replayed on iframe load and on the ready ping, so a
  Reload right after an order would drop a cup, which
  `tests/e2e/tests/visualizer-interaction.spec.ts` forbids.
- **A one-time message plus an echo probe** that reconnects when the stream
  has not carried the order within a few seconds. Under a checkout burst the
  stream can omit the order legitimately, so the probe would raise false
  alarms during performance runs.
- **Leave it to the stream.** Loses the visitor's cup under load.

Status:

- **A sample scene label (chosen).** Names the one false signal a homepage
  visitor sees; no test or script changes.
- **A last-frame age and "reconnecting…" in the status line.** The stream
  sends frames only on connect and on change, so a healthy quiet shop would
  read "last frame 10 min ago". "reconnecting…" would be overwritten in the
  same tick by `polling…`. The status line is hidden on the homepage.
- **A Live / Reconnecting / Offline header badge.** "Live" still shows on a
  stream a proxy holds open without frames, and the change reaches the k6
  `browser-purchase` check and WEB-UAT-13.

## Testing

- Vitest, the send helper: a new placed ID sends; the same ID again does
  not; no ID does not; a second, different ID sends.
- e2e, `tests/e2e/tests/visualizer-interaction.spec.ts`: with the scene
  stream holding back frames, Add and Place Order give one rain cup with the
  placed order's ID; the Reload check still finds no rain cup; a failing
  first fetch shows the label, and a real scene hides it.
- Browser, on the rebuilt `web` and `visualizer-3d` images: WEB-UAT-14 as
  rewritten; with the BFF stopped, a page load shows the label, and
  starting the BFF hides it within a few seconds.

## Non-goals

- A BFF heartbeat, a watchdog, event IDs and resume: the Phase 3 contract
  work, per the follow-ups doc.
- Any change to the header badge, the k6 scenarios, or the standalone status
  strings.
- Marking the visitor's cup apart from other visitors' cups.
