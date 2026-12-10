# Visualizer simplification implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A still hero that disappears on checkout, one snapshot-only rain path with steam while hot and a 0.9 s linger, a readiness handshake for the embed, and less code.

**Architecture:** Keep the nginx Three.js app, the `/viz` iframe, the BFF snapshot and SSE stream, and polling. Change behaviour inside: the scene's `postMessage` bridge carries only the selection and a ping/ready handshake; rain comes only from snapshots.

**Tech Stack:** Static ESM Three.js 0.161 (no build, no unit runner; tested through Playwright with an inspection script appended to `scene.js`), Next.js 14 + SWR 2 (Vitest for `src/lib/**`), Playwright, Python unittest for k6 source checks.

**Spec:** [`docs/superpowers/specs/2026-12-10-visualizer-simplification-design.md`](../specs/2026-12-10-visualizer-simplification-design.md)

## Global Constraints

- Message types: `expresso:visualizer-selection`, `expresso:visualizer-ping`, `expresso:visualizer-ready`. `expresso:visualizer-order-placed` no longer exists.
- Badge label after the handshake: `Ready` (test ID `visualizer-status` unchanged). Other labels unchanged: `Loading`, `Error`, `Not Configured`.
- Ping interval 500 ms while loading; the 12 s timeout to the error state stays.
- `LINGER_MS = 900`; seven floor spots; `PENDING_CAP = 10`, oldest waiting order dropped on overflow.
- Polling 2 s, SSE retry 5 s, endpoints and scene contract unchanged.
- Status strings: `live (sse)`, `live`, `polling…`, `error · <reason>`, `offline`.
- No new scene objects. PS1 art rules (`docs/visualizer/art-direction.md`).
- English, no AI attribution, no secrets. Docs follow the `technical-writing` skill (load it before Task 6).
- Commits only when the owner asks; the Delivery section of the spec gives the three slices (Task 1 / Tasks 2 and 3 / Tasks 4 to 6).

## Review Focus

1. An old web build sends a selection that still carries `phase: "selected"`: the scene shows the hero (extra fields ignored). Test in Task 2.
2. A selection whose product category is not `drink`: no hero, no console error. Test in Task 2.
3. Clicking "Reload visualizer" after Ready: the new iframe reaches Ready again without the 12 s error. Test in Task 1.
4. A cold order whose `coolsAt` is still ahead of the browser clock (server clock ahead): the cup never steams. Test in Task 4.
5. Checkout succeeds while the cart refetch never answers: the hero is gone anyway, and the order detail still opens. Test in Task 2.

## Commands

- Web unit: `pnpm --filter @mini-commerce/web test`
- e2e (both specs): `pnpm --filter @mini-commerce/e2e exec playwright test tests/visualizer-interaction.spec.ts tests/visualizer-hot-cups.spec.ts`
- Python: `uv run --no-project --python 3.12 --with-requirements vendor/punch/requirements.txt python -m unittest discover -s scripts/pg/tests -t scripts` (run from the repo root; `pnpm pg:test` body)
- Gates: `pnpm lint && pnpm format && pnpm typecheck && pnpm test`

Baseline before Task 1: record the e2e result of both specs (6 known failures in `visualizer-interaction.spec.ts`, 7 passing in `visualizer-hot-cups.spec.ts`).

---

### Task 1: Readiness handshake and the Ready badge

**Files:**

- Create: `apps/web/src/lib/visualizer/bridge.ts`, `apps/web/src/lib/visualizer/bridge.test.ts`
- Modify: `apps/web/src/components/visualizer/VisualizerEmbed.tsx`, `apps/visualizer-3d/public/scene.js` (message listener), `tests/performance/k6/scenarios/browser-purchase/browser-purchase.ts:125-135`, `scripts/pg/tests/test_browser_alignment.py:85-91`
- Test: `tests/e2e/tests/visualizer-interaction.spec.ts`, `tests/e2e/tests/visualizer-hot-cups.spec.ts` (`openScene`)

**Interfaces:**

- Produces (`bridge.ts`): `SELECTION_MESSAGE`, `PING_MESSAGE`, `READY_MESSAGE` string constants; `isReadyMessage(event: Pick<MessageEvent, "origin" | "source" | "data">, frame: MessageEventSource | null | undefined, origin: string): boolean`.
- Produces (scene): on a same-origin message from `window.parent` with `type === "expresso:visualizer-ping"`, posts `{ type: "expresso:visualizer-ready" }` to the parent at `window.location.origin`. Boot-time ready post stays.

- [ ] **Step 1: Write failing tests**
  - `bridge.test.ts`, `isReadyMessage`: true for `{ origin, source: frame, data: { type: READY_MESSAGE } }`; false for another origin, another source, `frame` null, and `data.type` equal to `PING_MESSAGE`.
  - `test_browser_alignment.py`: rename to `test_browser_visualizer_check_requires_ready`; assert `'"Ready"'` in the check and `'"Connected"'` not in it.
  - `visualizer-interaction.spec.ts`, new test `the embed reports Ready when the scene loads before the page hydrates`: route `**/_next/static/chunks/**` to continue after a 3 s delay (the `/viz` files and API mocks answer at once), `goto("/")`, then `expect(page.getByTestId("visualizer-status")).toHaveText("Ready", { timeout: 10_000 })` with no reload click.
  - Same spec, `Reload visualizer returns the badge to Ready`: after Ready, click "Reload visualizer", expect `Ready` within 5 s and never `Error`.
- [ ] **Step 2: Run them, expect FAIL** (Vitest: module missing; Python: `"Ready"` not found; e2e: badge stays `Loading`, then `Error`).
- [ ] **Step 3: Implement**
  - Scene: answer the ping as in Interfaces.
  - `VisualizerEmbed`: drop `onLoad`/`handleLoad`; while `iframeStatus === "loading"`, post `{ type: PING_MESSAGE }` to `iframeRef.current?.contentWindow` every 500 ms (effect keyed on `iframeStatus` and `retryCount`); the message listener uses `isReadyMessage(event, iframeRef.current?.contentWindow, window.location.origin)`, sets `"loaded"`, and calls `sendSelection()`. `StatusBadge` label for `loaded` is `Ready`. Use `SELECTION_MESSAGE` for the selection post.
  - `browser-purchase.ts`: poll for and check `"Ready"`; comment: Ready means the scene's renderer started inside the iframe; it does not show that the order feed is live.
  - `visualizer-hot-cups.spec.ts` `openScene`: remove the Reload click and its comment; wait for `getByTestId("visualizer-status")` to have text `Ready`.
- [ ] **Step 4: Run Vitest, the Python test, and both e2e specs; expect the new tests PASS and no new failures against the baseline.**

### Task 2: A still hero that leaves on checkout

**Files:**

- Create: `apps/web/src/lib/cart/cleared-cart.ts`, `apps/web/src/lib/cart/cleared-cart.test.ts`
- Modify: `apps/web/src/components/cart/CartProvider.tsx`, `apps/web/src/components/cart/CartCheckoutPanel.tsx:74-82`, `apps/web/app/page.tsx` (drop `justPlacedOrderId`), `apps/web/src/components/visualizer/VisualizerEmbed.tsx` (selection), `apps/visualizer-3d/public/layout/render.js`, `apps/visualizer-3d/public/scene.js` (one animation loop)
- Delete: `apps/visualizer-3d/public/objects/scene-meshes.js` (its drink branch moves into `render.js`)
- Test: `tests/e2e/tests/visualizer-interaction.spec.ts`

**Interfaces:**

- Produces: `clearedCart(cart: Cart | undefined, cartId: string): Cart | undefined`, returning the cart with `items: []`, `itemCount: 0`, `total.amountMinor: 0` when `cart?.cartId === cartId`, else `cart` unchanged.
- Produces: `CartViewModel.clearCheckedOutCart(cartId: string): void`, which calls SWR `mutate((current) => clearedCart(current, cartId), { revalidate: true })`.
- Produces: `VisualizerSelection = { productId: string; product?: SelectionProduct }`.
- Produces (`render.js`): `createRenderer({ dataGroup }) -> { renderScene(scene), setSelection(next) }`; `HERO_SCALE = 1.45`, `HERO_FLOOR_Y = 0.002`; hero at `(0, HERO_FLOOR_Y, 0)`, rotation 0; `userData = { productId, isHero: true }`. `createAnimator`, `sceneObjectCount`, `ORDERED_Z`, `SELECTED_Z`, `SPAWN_DURATION_MS` are gone.
- Produces (`scene.js`): one `requestAnimationFrame` loop that calls `rainRenderer.tick(performance.now())` then `renderer.render(scene, camera)`. Module-scope names `scene`, `camera`, `renderer`, `dataGroup`, `rainGroup`, `rainRenderer`, `createRainRenderer`, `THREE` stay (the e2e inspection scripts use them).

- [ ] **Step 1: Write failing tests**
  - `cleared-cart.test.ts`: matching `cartId` empties items, count, and amount (currency kept); another `cartId` returns the same object; `undefined` returns `undefined`.
  - Interaction spec, replace `selected cup rotates, checkout moves it closer…` (both widths) with `the selected cup stands still in frame and leaves on checkout while the cart refetch hangs at ${width}px`: add `holdCartRefetch` to `installScene` (after `POST /orders`, `GET /cart` never answers); hero `rotation` equal over 500 ms; hero `bounds` inside (-1, 1); drag and wheel leave `camera` unchanged; Place Order → `hero` polls to `null`, `home-orders` visible, `camera` unchanged; "Reload visualizer" → Ready, `hero` null, `rain` `[]`. The snapshot type drops `phase`; the inspection script drops `angles()`.
  - Same spec: `failed checkout keeps the selected cup` asserts the same `uuid`, `z`, and `rotation`; `selection made before the iframe loads…` drops the `phase` assertion; delete `close-up uses the purchased product even when the cached cart differs`.
  - Review Focus 1: `a selection that still carries a phase shows the cup` (post `{ productId, product, phase: "selected" }`, hero appears).
  - Review Focus 2: `a selection that is not a drink shows no cup` (post a product with `category: "food"`, hero stays `null`, no `pageerror` in the frame).
- [ ] **Step 2: Run, expect FAIL** (helper missing; hero still spins; hero stays until the refetch; food selection builds a cube).
- [ ] **Step 3: Implement** the interfaces above. `CartCheckoutPanel` reads `const submittedCartId = cart.cartId` before `await expressoApi.checkout(...)` and calls `clearCheckedOutCart(submittedCartId)` instead of `refreshCart()`. `setSelection` accepts `null` or an object with a non-empty string `productId` and, when present, `product.productId === productId`; other fields are ignored. Rebuild the hero only when `[productId, category, assetConfig]` changes.
- [ ] **Step 4: Run Vitest and both e2e specs; expect the new tests PASS, no new failures.**

### Task 3: Rain only from snapshots

**Files:**

- Delete: `apps/web/src/lib/visualizer/order-placed.ts`, `apps/web/src/lib/visualizer/order-placed.test.ts`
- Modify: `apps/web/src/components/visualizer/VisualizerEmbed.tsx` (order-placed effect and `justPlacedOrderId` prop), `apps/visualizer-3d/public/scene.js` (order-placed branch), `apps/visualizer-3d/public/layout/rain-render.js` (`noteOrderPlaced`)
- Test: both e2e specs

**Interfaces:**

- Produces: `createRainRenderer({ rainGroup }) -> { handleScene(scene), tick(now, wallNow = Date.now()) }`.

- [ ] **Step 1: Write failing tests** (interaction spec)
  - `a placed order rains from the scene data, not from the page`: `freezeScene: true`; Place Order; after 3 s `rain` is `[]`.
  - `the visitor's order rains once the scene data carries it`: default scene; Place Order; `rain` ids poll to `["ord_viz_placed"]` within 10 s (the mocked stream ends after one frame, so polling delivers it).
  - `a snapshot seeds the baseline once and replays rain nothing twice`: inspection `simulateDedupe()` on a private renderer: baseline `[old]` → no cup; `[a, old]` → `["a"]`; the same snapshot again → still `["a"]`; a second renderer whose first snapshot is `[a, old]` → no cup.
  - Delete `the visitor's own cup drops without the stream`, `a reloaded scene does not drop the placed cup again`, `a placed order rains once, before or after the first snapshot`, `ignores a malformed order-placed message`, and `simulateOrderPlaced`. In the hot-cups spec delete `the visitor's own cup steams until a snapshot gives its deadline` and drop `phase`/`orderId` from the selection posts.
- [ ] **Step 2: Run, expect FAIL** on the freeze test (the local drop still spawns a cup).
- [ ] **Step 3: Remove** the order-placed message on both sides and `noteOrderPlaced`.
- [ ] **Step 4: Run Vitest and both e2e specs; expect PASS, no new failures.**

### Task 4: Linger and the waiting-queue cap

**Files:**

- Modify: `apps/visualizer-3d/public/layout/rain-render.js`
- Test: `tests/e2e/tests/visualizer-hot-cups.spec.ts`, `tests/e2e/tests/visualizer-interaction.spec.ts`

**Interfaces:**

- Produces: cup `userData = { orderId, spot, state: "falling" | "landed", landedWall: number | null, hotUntil: number }`; `landedWall` is `wallNow` on the landing frame.
- Deadline from a snapshot order: hot → `Date.parse(coolsAt)` if finite, else `Infinity`; cold → `Math.min(Date.parse(coolsAt), Date.now())` if finite, else `-Infinity`.
- Removal rule, per frame: `state === "landed" && wallNow >= hotUntil && wallNow >= Math.max(landedWall, hotUntil) + LINGER_MS` disposes the cup.
- Queue: after `handleScene` queues new orders, drop from the front while `pending.length > PENDING_CAP`.

- [ ] **Step 1: Write failing tests**
  - Hot-cups inspection gains `window.__hotCupTest.lab` over a private group and renderer: `start()`, `scene(orders)`, `tick(now, wall)`, `cups() -> [{ id, state, steaming, landedWall }]`. Times: `T = Date.parse("2026-01-01T00:00:00.000Z")`; fall by ticking `now` 0 to 5000 in 100 ms steps with `wall = T - 10_000 + now`.
  - `a landed cup stops steaming at coolsAt and leaves 900 ms later`: hot, `coolsAt = T`; steaming at `T - 1`; not steaming and present at `T`; present at `T + 899`; gone at `T + 900`.
  - `a later cold snapshot keeps the known coolsAt`: as above, then at `T + 100` `scene([{ o, cold, coolsAt: T }])`; present at `T + 899`, gone at `T + 900`.
  - `a tab that resumes after the linger removes the cup on its first frame`: landed hot cup, one tick at `T + 60_000`, gone.
  - `a cold order stays 900 ms after landing`: cold, `coolsAt = T - 60_000`; never steaming; present at `landedWall + 899`, gone at `landedWall + 900`.
  - Review Focus 4: `a cold order with coolsAt ahead of the browser clock never steams` (`coolsAt` one hour after the real `Date.now()`, every tick's `steaming` false).
  - Interaction spec, replace `rain persists in distant stacks…` with `a burst queues the newest ten and the floor keeps the newest seven`: private renderer, baseline `[]`, one snapshot of 15 orders newest first (`stack-0` newest); tick in 150 ms steps until the queue drains, recording every cup id ever seen; seen ids are exactly `stack-0` to `stack-9`; the final floor is `stack-0` to `stack-6`, all landed.
  - Live test `a cup stops steaming and leaves at its coolsAt without a new event` keeps its 8 s budget.
- [ ] **Step 2: Run, expect FAIL** (no linger: gone at `T`; cold cup removed before `+899` on the cold-snapshot case; 15 cups spawned).
- [ ] **Step 3: Implement** the interfaces; rename `SETTLE_MS` to `LINGER_MS`; update the file header comment.
- [ ] **Step 4: Run both e2e specs; expect PASS, no new failures.**

### Task 5: Transport takeover and pruning

**Files:**

- Delete: `apps/visualizer-3d/public/fallback.js`
- Modify: `apps/visualizer-3d/public/transport.js`, `apps/visualizer-3d/public/scene.js`, `apps/visualizer-3d/public/index.html` (`#sample-scene`, HUD status comment), `apps/visualizer-3d/public/style.css` (`.sample-scene` rules), `apps/visualizer-3d/public/materials.js` (`STATUS_COLORS`, `desaturateHex`)
- Test: `tests/e2e/tests/visualizer-interaction.spec.ts`

**Interfaces:**

- Produces: `initTransport({ onScene, statusEl }) -> { connect(), pauseForHidden() }`. Status strings per Global Constraints. A fetch failure shows `error · <reason>` after a snapshot has rendered, `offline` before. A poll response is discarded when a valid SSE snapshot arrived after that poll started.

- [ ] **Step 1: Write failing tests** (interaction spec)
  - `a poll that finishes after the stream took over is not rendered`: `installScene` option `staleFirstPoll`: the first `/visualization/events` request answers 503, the first `/visualization` request waits on a gate and answers `latestActivityAt: 1`, later ones answer `3`, the next events request answers `2`. The inspection script wraps `rainRenderer.handleScene` to record each scene's `latestActivityAt`. After the recorded list contains `2`, release the gate, wait 3 s: `1` never appears after `2`.
  - `a stream that ends starts polling`: count `/visualization` requests after the first events response; expect at least one within 3 s.
  - `the scene is empty and says offline when the BFF is down on first load`: `sceneDown`; frame `#status` reads `offline`; `#sample-scene` count 0; `hero` null, `rain` `[]`; after `restoreScene()` the status reads `live` and `rain` stays `[]` (the first real snapshot seeds the baseline). Replaces the sample-label test.
- [ ] **Step 2: Run, expect FAIL** (stale poll recorded; sample label present).
- [ ] **Step 3: Implement** the transport change with an SSE snapshot counter captured at poll start; remove the fallback scene, its label and CSS, `STATUS_COLORS`, `desaturateHex`, and every `sceneObjectCount` use.
- [ ] **Step 4: Run both e2e specs and `pnpm lint && pnpm format && pnpm typecheck && pnpm test`; expect PASS, no new failures.**

### Task 6: Documents

**Files:**

- Create: `docs/next-steps/visualizer-simplification.md` (status shipped, what changed, spec link, superseded designs: `2026-12-06-sse-liveness-own-cup-design.md`)
- Modify: `docs/specs/synchronized-single-cup-order-visualizer-and-live-rain.md` (CUP-003 to CUP-006), `apps/visualizer-3d/README.md` (module table, status strings, sample label), `docs/next-steps/order-temperature.md` (scene section: linger, no visitor cup), `docs/next-steps/expresso-order-counter.md`, `docs/next-steps/visualizer-reactivity.md`, `docs/next-steps/sse-liveness.md` (visitor cup and sample label bullets), `docs/architecture/processes.md:77-79`, `docs/architecture/web-entry-point.md:62-66`, `docs/uat/web-app-uat.md` (badge `Ready`, WEB-UAT-14 note), `docs/next-steps/README.md` (items 2 and 10, Done row), `apps/bff/src/modules/visualization/visualization.service.ts` (`toSceneOrder` comment: "a floor cup's steam", not "a counter cup's")

- [ ] **Step 1: Load the `technical-writing` skill.**
- [ ] **Step 2: Edit** each file to state current behaviour only. Past UAT run records stay as written.
- [ ] **Step 3: Verify** `git grep -n "order-placed\|ORDERED_Z\|Sample scene\|noteOrderPlaced\|justPlacedOrderId"` lists only historical specs and plans; `pnpm format` passes for the touched Markdown.

### Task 7: Live check

- [ ] **Step 1:** Rebuild: `docker compose --profile web --profile viz -f infra/docker/compose.yaml up -d --build --wait bff visualizer-3d` (plus web if it runs in a container).
- [ ] **Step 2:** In a browser at the live stack: add the cup (still hero), Place Order (hero gone, cup falls and steams), screenshot both; with `ORDER_COOL_DOWN_SECONDS` short or a placed cold order, see the cup leave about 0.9 s after cooling.
- [ ] **Step 3:** Report results against the baseline, naming any remaining failure.
