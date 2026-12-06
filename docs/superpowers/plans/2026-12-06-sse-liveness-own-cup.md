# SSE Liveness Own Cup and Sample Scene Label Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The visitor's own cup drops the moment Place Order succeeds, with or without the scene stream, and the offline fallback scene says it is a sample.

**Architecture:** The web app's `VisualizerEmbed` posts a one-time `expresso:visualizer-order-placed` message into the iframe; `scene.js` hands the ID to the rain renderer, which queues a cup unless it has already seen the ID. `scene.js` shows a fixed label element while the scene it draws is `FALLBACK_SCENE`.

**Tech Stack:** TypeScript and React (Next.js web app), Vitest (node environment, `src/**/*.test.ts`), plain ESM and Three.js (visualizer), Playwright e2e (`tests/e2e`, not in CI), Chromium through the Playwright MCP server.

**Spec:** [`docs/superpowers/specs/2026-12-06-sse-liveness-own-cup-design.md`](../specs/2026-12-06-sse-liveness-own-cup-design.md)

## Global Constraints

- English; no credentials; no AI attribution in commits or docs.
- Load the `technical-writing` skill for doc edits: no em or en dashes, sentence-case headings, no delivery history in descriptive docs or code comments.
- Message: `{ type: "expresso:visualizer-order-placed", orderId: string }`, posted with `window.location.origin` as the target origin, never on iframe load, on the ready ping, or on a selection change.
- Label copy, exact: `Sample scene · live data unavailable`.
- No change to the header badge, `tests/performance/k6/`, WEB-UAT-13, or the standalone status strings.
- e2e command: `pnpm --filter @mini-commerce/e2e exec playwright test tests/visualizer-interaction.spec.ts --project chromium --reporter=line`.

## Review Focus

1. Place Order before the iframe has loaded (it is `loading="lazy"`): the message is lost without an error, and the stream later drops exactly one cup. Task 1 pins the note-before-first-snapshot path with `simulateOrderPlaced`.
2. Two orders a few seconds apart: two cups, one per order ID. Task 1's helper test "announces a second, different order".
3. Reload visualizer within the 1 s ordered window: no cup in the new iframe. Task 1 keeps the existing Reload assertion green.
4. A malformed or foreign message (`orderId` missing, a number, empty; another `type`): ignored, no throw, no cup. Task 1 e2e "ignores a malformed order-placed message".
5. The BFF comes back while the sample scene shows: the label hides on the first real snapshot. Task 2 e2e.

---

### Task 1: The visitor's own cup

**Files:**
- Create: `apps/web/src/lib/visualizer/order-placed.ts`, `apps/web/src/lib/visualizer/order-placed.test.ts`
- Modify: `apps/web/src/components/visualizer/VisualizerEmbed.tsx`, `apps/visualizer-3d/public/scene.js` (message listener), `apps/visualizer-3d/public/layout/rain-render.js`
- Test: `tests/e2e/tests/visualizer-interaction.spec.ts`

**Interfaces:**
- Produces: `ORDER_PLACED_MESSAGE = "expresso:visualizer-order-placed"` and `orderToAnnounce(placedOrderId: string | null, lastSentOrderId: string | null): string | null` (the ID to post, or `null`); the rain renderer's `noteOrderPlaced(orderId: string): void`.

- [ ] **Step 1: Baseline.** Run the e2e command. Record which tests fail before any change (pre-existing failures are not this task's).
- [ ] **Step 2: Write the failing Vitest tests** in `order-placed.test.ts`, describe `"orderToAnnounce"`:
  - `"announces a newly placed order"`: `orderToAnnounce("ord_1", null)` → `"ord_1"`.
  - `"does not announce the same order twice"`: `orderToAnnounce("ord_1", "ord_1")` → `null`.
  - `"announces nothing without a placed order"`: `(null, null)`, `(null, "ord_1")`, `("", null)` → `null`.
  - `"announces a second, different order"`: `orderToAnnounce("ord_2", "ord_1")` → `"ord_2"`.
- [ ] **Step 3: Run** `pnpm --filter @mini-commerce/web exec vitest run src/lib/visualizer/order-placed.test.ts`. Expected: FAIL (module not found).
- [ ] **Step 4: Write the failing e2e tests** in `visualizer-interaction.spec.ts`:
  - `installScene` option `freezeScene?: boolean`: `/visualization` keeps returning the orders that existed at install, so polling never carries the placed order.
  - Inspection hook `simulateOrderPlaced()` on `window.__visualizerTest` (with its type in `declare global`): on a scratch group, renderer A gets `handleScene({ recentOrders: [{ orderId: "old" }] })`, `noteOrderPlaced("placed")`, `handleScene({ recentOrders: [{ orderId: "placed" }, { orderId: "old" }] })`; renderer B gets `noteOrderPlaced("early")` before its first `handleScene({ recentOrders: [{ orderId: "early" }, { orderId: "old" }] })`; tick both past `SPAWN_STAGGER_MS`; return each renderer's cup IDs.
  - `"the visitor's own cup drops without the stream"`: `installScene(page, { freezeScene: true })`, Add, Place Order; poll until `snapshot(frame).rain` has one cup with `id` `"ord_viz_placed"`.
  - `"a placed order rains once, before or after the first snapshot"`: `simulateOrderPlaced()` gives A `["placed"]` and B `["early"]`.
  - `"ignores a malformed order-placed message"`: post `{ type: "expresso:visualizer-order-placed" }`, `{ ..., orderId: 42 }`, and `{ ..., orderId: "" }` from the page into the iframe; after 500 ms `rain` is `[]`.
- [ ] **Step 5: Run** the e2e command. Expected: the three new tests FAIL (no cup; `noteOrderPlaced` is not a function); the malformed-message test may pass now and must stay green.
- [ ] **Step 6: Implement** `order-placed.ts`; in `VisualizerEmbed`, an effect on `justPlacedOrderId` that calls `orderToAnnounce` with a ref holding the last sent ID, posts the message, and updates the ref. Add the one-line comment at both senders: the selection is state and is replayed; the placed order is an event and is sent once.
- [ ] **Step 7: Implement** `noteOrderPlaced` in `rain-render.js` per the spec (seen: nothing; otherwise `rememberSeen` and queue), export it from the factory, and correct the baseline comment (the baseline is seeded once per page load; a reconnect snapshot spawns cups for orders placed while disconnected). In `scene.js`, accept the new type behind the existing parent, source, and origin checks; require a non-empty string `orderId`; call `rainRenderer.noteOrderPlaced` inside `try`. Name the new message in the bridge comment.
- [ ] **Step 8: Run** the Vitest command and the e2e command. Expected: the new tests pass; the Reload test still finds `rain` `[]`; no failure beyond the Step 1 baseline.
- [ ] **Step 9: Run** `pnpm test`, `pnpm typecheck`, `pnpm lint`, `pnpm format`. Expected: all pass.
- [ ] **Step 10: Commit** `feat(viz): drop the visitor's own cup without waiting for the stream`.

### Task 2: The sample scene label

**Files:**
- Modify: `apps/visualizer-3d/public/index.html` (label element; status comment), `apps/visualizer-3d/public/style.css`, `apps/visualizer-3d/public/scene.js` (`onScene`)
- Test: `tests/e2e/tests/visualizer-interaction.spec.ts`

**Interfaces:**
- Produces: `<p id="sample-scene" class="sample-scene" hidden>Sample scene · live data unavailable</p>` inside `<main id="stage">` (outside `.hud`, so embed mode keeps it), positioned over the canvas.

- [ ] **Step 1: Write the failing e2e test** `"the offline scene is labelled as a sample until live data arrives"`: `installScene` option `sceneDown?: boolean` that makes `/visualization` answer 503 until a returned `restoreScene()` is called; load `/`; in the scene frame `#sample-scene` is visible with the exact copy; call `restoreScene()`; within 5 s `#sample-scene` is hidden.
- [ ] **Step 2: Run** the e2e command. Expected: the new test FAILS (no `#sample-scene`).
- [ ] **Step 3: Implement** the element, a small style over the stage (readable on the white room in both modes), and in `onScene` set `hidden` to `sceneData !== FALLBACK_SCENE`. Add the label to the `#status` comment in `index.html`.
- [ ] **Step 4: Run** the e2e command. Expected: the new test passes; no failure beyond the Task 1 baseline.
- [ ] **Step 5: Run** `pnpm test`, `pnpm typecheck`, `pnpm lint`, `pnpm format`. Expected: all pass.
- [ ] **Step 6: Commit** `feat(viz): label the offline fallback scene as a sample`.

### Task 3: Validation and record

**Files:**
- Modify: `docs/next-steps/sse-liveness.md`, `docs/next-steps/README.md` (item 11), `docs/uat/web-app-uat.md` (WEB-UAT-14), `docs/architecture/processes.md` (visualization sequence and bridge paragraph), `apps/visualizer-3d/README.md` (fallback note), `docs/architecture/web-entry-point.md` (fallback sentence)

- [ ] **Step 1: Rebuild** `ORDER_COOL_DOWN_SECONDS=30 docker compose --profile web --profile viz -f infra/docker/compose.yaml up -d --build --wait bff web visualizer-3d`. Expected: all healthy.
- [ ] **Step 2: Browser checks** on `http://localhost:3000`:
  - WEB-UAT-14 as the spec rewrites it: Add, 35 s quiet, Place Order: one cup drops in the embedded scene; 35 s quiet, then an order placed in a second browser context: one cup drops in the first page's embedded scene.
  - Reload visualizer right after Place Order: no cup.
  - Demo Mode Place Order: one cup drops.
  - `docker compose ... stop bff`, load the page: the embedded scene shows the label; `start bff`: the label hides within a few seconds.
- [ ] **Step 3: Update** the docs:
  - `sse-liveness.md`: both items move to "What shipped"; the end-to-end liveness item gains the parked ideas and the note from the spec; the WEB-UAT-14 bullet describes the second-window order.
  - `README.md` item 11: remove "a truthful status line".
  - WEB-UAT-14: the steps and Expected lines from Step 2.
  - `processes.md`: a `Web->>Frame: order placed (once)` arrow and one sentence on why it is separate from the selection.
  - Visualizer README and `web-entry-point.md`: the fallback scene shows the sample label.
  - Verify: every relative link in the changed docs resolves; `grep -nP "\x{2014}|\x{2013}| -- "` on the changed docs finds nothing.
- [ ] **Step 4: Commit** `docs: record the own-cup message and the sample scene label`.
