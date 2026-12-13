# Catalog cup and order stack implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A spinning, steaming 3D cup on the catalog's drink card and quick view; a visualizer that shows only placed orders as a never-shrinking stack of cup columns, drawn with shared GPU resources, with a camera that rises, tilts, and pulls back inside the room.

**Architecture:** Keep the nginx Three.js app, the `/viz` proxy, the BFF snapshot and SSE stream, and polling. The scene loses the hero and the selection message; `layout/rain-render.js` becomes `layout/stack-render.js` (instanced cups, records instead of per-cup groups) plus a pure `layout/stack-layout.js` and a `layout/stack-camera.js`. A second static entry, `product.html` + `product.js`, draws the showcase cup; the web app embeds it through one shared component.

**Tech Stack:** Static ESM Three.js 0.161 (no build, no unit runner; tested through Playwright with inspection code appended to the served module), Next.js 14 + SWR 2 (Vitest for `src/**/*.test.ts`, node environment), Playwright.

**Spec:** [`docs/superpowers/specs/2026-12-13-catalog-cup-and-order-stack-design.md`](../specs/2026-12-13-catalog-cup-and-order-stack-design.md)

## Global Constraints

- Message types after this plan: `expresso:visualizer-ping` (page to frame) and `expresso:visualizer-ready` (frame to page). `expresso:visualizer-selection` no longer exists.
- Ping every 500 ms while an embed loads; 12 s without ready means failure (scene embed: Error badge; product cup: icon stays, iframe removed).
- Stack: `COLUMN_HEIGHT = 9`, cup scale `0.4`, `MAX_CUPS = 2000`, cups never leave. A backlog of 100 queued cups is fully landed within 5,000 ms. The first snapshot after load seeds seen orders and adds no cup; dedupe by `orderId`.
- Steam: only a column's top cup, while browser clock is before its order's `coolsAt` (existing `deadlineOf` rules).
- Camera base pose: position `(1.5, 0.8, 2.0)`, look-at `(0, 0.30, 0)`. Maximum tilt 40 degrees below horizontal. Glide about 1,000 ms. Never closer. Stays inside `ROOM` (`{ width: 6, depth: 6, height: 3 }`) with a 0.3 margin. When room-limited, the oldest columns leave the frame, never the newest.
- Showcase spin: 0.48 rad/s, time-based; none under `prefers-reduced-motion: reduce`; steam always animates and is not a child of the spinning cup.
- Shared materials only for stack cups. Showcase cup and steam keep one material per mesh (`docs/visualizer/art-direction.md`).
- PS1 look unchanged: `ESPRESSO_PALETTE`, `makePsxTexture(color, 16)`, `MeshLambertMaterial({ flatShading: true })`, 26 triangles per cup.
- Scene contract, endpoints, polling (2 s), SSE retry (5 s), status strings unchanged.
- No new scene objects beyond the stack and the showcase page.
- English; no AI attribution in commits or docs (repo `CLAUDE.md`); no ticket or task IDs in code comments. Docs follow the `technical-writing` skill: no em or en dashes, sentence-case headings.
- Playwright runs with `reducedMotion: "reduce"` by default (`tests/e2e/playwright.config.ts`); a spin test overrides it with `test.use({ contextOptions: { reducedMotion: "no-preference" } })`.

## Review Focus

1. A tab hidden for minutes, then shown: the reconnect snapshot adds cups for unseen orders, each lands at its own column slot (no two cups share a slot, no teleport past the floor). Test in Task 2.
2. The stage resizes from wide to narrow while the stack is large: the camera refits at once, is never closer than before, and the newest cup stays in frame. Test in Task 3.
3. `/viz/product.html` answers 404 or never loads: the card shows the icon, no blank square, no console error loop. Test in Task 5.
4. Opening and closing the quick view twenty times: no "Too many active WebGL contexts" console warning, because the dialog's iframe unmounts on close. Test in Task 5.
5. One order delivered by a poll and again by SSE, or replayed after reconnect: exactly one cup. Test in Task 2.

## Commands

- Web unit: `pnpm --filter @mini-commerce/web test`
- e2e (visualizer and catalog specs): `pnpm --filter @mini-commerce/e2e exec playwright test tests/visualizer-interaction.spec.ts tests/visualizer-hot-cups.spec.ts tests/catalog-product-cup.spec.ts`
- e2e parity (live stack, `./dev up full`): `pnpm --filter @mini-commerce/e2e test:e2e:parity`
- Gates: `pnpm lint && pnpm format && pnpm typecheck && pnpm test`
- Live smoke: `./dev up full && ./dev smoke`

Baseline before Task 1: record the result of both visualizer specs plus `frontend-certification`, `visual-integrity`, and `homepage-workspace` specs; later tasks must not add failures to that baseline.

---

### Task 1: Remove the hero and the selection message

**Files:**

- Delete: `apps/visualizer-3d/public/layout/render.js`
- Modify: `apps/visualizer-3d/public/scene.js` (imports, `dataGroup`, `renderScene`, the message listener), `apps/web/src/components/visualizer/VisualizerEmbed.tsx`, `apps/web/src/lib/visualizer/bridge.ts`, `apps/web/src/lib/visualizer/bridge.test.ts`
- Test: `tests/e2e/tests/visualizer-interaction.spec.ts`, `tests/e2e/tests/visualizer-hot-cups.spec.ts`, `tests/e2e/tests/visualizer-surface-parity.spec.ts`

**Interfaces:**

- Produces (`bridge.ts`): `PING_MESSAGE`, `READY_MESSAGE`, `isReadyMessage(...)` unchanged; new `EMBED_PING_INTERVAL_MS = 500` and `EMBED_READY_TIMEOUT_MS = 12_000` (moved from `VisualizerEmbed.tsx`); `SELECTION_MESSAGE` removed.
- Produces (`scene.js`): the listener handles only `expresso:visualizer-ping`; `onScene` calls only the order renderer.

- [ ] **Step 1: Write failing tests**
  - `bridge.test.ts` "match the messages the scene handles": expect `[PING_MESSAGE]`.
  - `visualizer-interaction.spec.ts`, new `the scene shows no cup while the cart holds one`: cart fixture with one drink item, open `/`, wait for `Ready`, assert the scene's object count from data (inspection: `scene.children` has no group with `userData.isHero`) is zero and stays zero for 500 ms.
  - Delete the hero cases: checkout motion (`the selected cup stands still ...`), `a selection that still carries a phase ...`, `a selection that is not a drink ...`, `selection made before the iframe loads ...`, `failed checkout keeps the selected cup`, `the cup appears once a delayed add response arrives`; in `visualizer-hot-cups.spec.ts` delete `the main cup never steams` and the `heroSteam`/`heroDistance` snapshot fields; in the parity spec drop the `heroes` count and its assertions.
- [ ] **Step 2: Run** web unit and the two visualizer specs. Expected: the bridge test and the new e2e case fail.
- [ ] **Step 3: Implement.** Delete `layout/render.js`; remove `dataGroup`, `createRenderer`, and the selection branch from `scene.js` (keep the ping answer and the boot ready post); in `VisualizerEmbed.tsx` remove `useCart`, the products SWR, `selection` state and `sendSelection` (the ready handler only sets `loaded`); import the two timing constants from `bridge.ts`. Update the scene.js header comment's module list.
- [ ] **Step 4: Run** web unit, `pnpm typecheck`, and both visualizer specs. Expected: pass, apart from baseline failures.
- [ ] **Step 5: Commit** `feat(visualizer)!: show placed orders only, retire the hero and its selection message`

---

### Task 2: The order stack

**Files:**

- Create: `apps/visualizer-3d/public/layout/stack-layout.js`, `apps/visualizer-3d/public/layout/stack-render.js`
- Delete: `apps/visualizer-3d/public/layout/rain-render.js`
- Modify: `apps/visualizer-3d/public/objects/espresso-cup.js`, `apps/visualizer-3d/public/scene.js`
- Test: `tests/e2e/tests/visualizer-hot-cups.spec.ts` (rewrite), `tests/e2e/tests/visualizer-interaction.spec.ts` (rain cases), `tests/e2e/tests/visualizer-surface-parity.spec.ts` (`readScene`)

**Interfaces:**

- Produces (`espresso-cup.js`): `buildEspressoParts(color, cfg = ESPRESSO_CFG)` returns `Array<{ name: "saucer" | "body" | "coffee" | "handle", geometry: BufferGeometry, material: Material, matrix: Matrix4 }>` with the same geometry, materials, and local placement `buildEspressoGroup` uses today; `buildEspressoGroup` is rebuilt on top of it with no visual change.
- Produces (`stack-layout.js`, pure, no Three.js import):
  - `COLUMN_HEIGHT = 9`, `STACK_SCALE = 0.4`, `STACK_STEP` (cup rim height `0.38` times `STACK_SCALE`), `COLUMN_SPACING` (builder's value, at least the scaled saucer width `0.192` plus a gap).
  - `slotOf(index: number): { column: number, level: number }`; `index` is the cup's 0-based placement order.
  - `columnCenter(column: number): { x: number, z: number }`; column 0 at `(0, 0)`, then a square spiral outward on a `COLUMN_SPACING` grid.
  - `landingY(level: number): number` = floor offset `0.02` plus `level * STACK_STEP`.
- Produces (`stack-render.js`): `createStackRenderer({ stackGroup, maxCups = 2000 })` returning:
  - `handleScene(scene)`: baseline, dedupe, deadline updates as today; queues every unseen order oldest first; no pending cap, but placed plus queued never exceeds `maxCups` (later orders are ignored).
  - `tick(now: number, wallNow = Date.now())`: spawns from the queue with a backlog-aware stagger (150 ms for a single cup), advances falls with `dt` clamped to 0.1 s, lands each cup at `landingY(level)`, updates steam.
  - `cups(): Array<{ orderId, column, level, state: "falling" | "landed", steaming: boolean, position: [x, y, z] }>` in placement order.
  - `columnBoxes(): Array<{ min: [x, y, z], max: [x, y, z] }>` oldest column first, each spanning its cups' landing slots (falling cups counted at their landing slot).
  - Draws cups with one `InstancedMesh` per part from `buildEspressoParts(ESPRESSO_PALETTE.midBeige)`, capacity `maxCups`, `frustumCulled = false`, each cup rotated to `CAMERA_AZIMUTH` as today. One steam group (`buildSteamGroup()`, own materials) per column, positioned on the column's top cup, visible only while that cup is hot.
  - Keeps `stackGroup.userData.stackCups` as the same records `cups()` reports, so the parity spec can read them from the live scene graph.
  - Seen-order memory bound: `maxCups + 500`.

- [ ] **Step 1: Write failing tests** in `visualizer-hot-cups.spec.ts`, replacing the rain lab with a stack lab over `createStackRenderer` (inspection appended to `scene.js`, same pattern as today):
  - `a hot order lands on the first column and steams`: one order after the baseline; `cups()` equals `[{ orderId: "o1", column: 0, level: 0, state: "landed", steaming: true }]` (ignoring `position`).
  - `only the top cup of a column steams`: three hot orders; levels 0, 1, 2 in column 0; `steaming` is `[false, false, true]`.
  - `cups stay long after cooling`: one hot order with `coolsAt = T`; at wall `T + 60_000` the cup is present, `steaming: false`.
  - `a cold order lands without steam`.
  - `the tenth cup starts a new column`: ten orders; the tenth is `{ column: 1, level: 0 }`.
  - `the cap refuses the 2,001st cup and removes none`: renderer with `maxCups: 2000`, 2,001 orders delivered in 201 snapshots of ten; `cups().length === 2000`, and the first cup's `orderId` is unchanged.
  - `a backlog of 100 lands within five seconds`: 100 orders in ten snapshots in one frame, ticks every 16 ms; every cup `landed` by `now = 5000`.
  - `a resumed tab lands each cup in its own slot` (Review Focus 1): baseline, then twelve orders, one tick with `now` advanced by 600,000 ms, then ticks until landed; slots `(column, level)` are unique and every `position[1]` equals `landingY(level)`.
  - In `visualizer-interaction.spec.ts`: replace `a burst queues the newest ten and the floor keeps the newest seven` with `a burst of more than ten new orders adds a cup for each without dropping any` (three snapshots of ten, 30 cups); keep the baseline and reconnect dedupe cases, retargeted at `stackGroup.userData.stackCups`, plus `the same order from a poll and the stream adds one cup` (Review Focus 5).
  - `a cup is drawn in the scene`: after one landed cup, the four instanced meshes have `count === 1` (guards against a records-only implementation).
- [ ] **Step 2: Run** the two visualizer specs. Expected: the new cases fail (no `createStackRenderer`).
- [ ] **Step 3: Implement** `buildEspressoParts`, `stack-layout.js`, `stack-render.js`; delete `rain-render.js`; in `scene.js` replace `rainGroup`/`createRainRenderer` with `stackGroup`/`createStackRenderer`. Spawn height: the cup's landing height plus a drop of the builder's choosing, so a backlog meets the 5 s bound. Update `readScene` in the parity spec to read `userData.stackCups` (fields `orderId`, `state`, `column`, `level`, `steaming`).
- [ ] **Step 4: Run** both visualizer specs, then `pnpm lint`. Expected: pass, apart from baseline failures.
- [ ] **Step 5: Commit** `feat(visualizer): stack placed-order cups in columns that never leave`

---

### Task 3: The stack camera

**Files:**

- Create: `apps/visualizer-3d/public/layout/stack-camera.js`
- Modify: `apps/visualizer-3d/public/scene.js` (frame loop, `onResize`)
- Test: `tests/e2e/tests/visualizer-hot-cups.spec.ts` (camera and cost cases)

**Interfaces:**

- Consumes: `columnBoxes()` from Task 2; `ROOM` from `objects/room.js`.
- Produces: `createStackCamera({ camera, room = ROOM, margin = 0.3, maxTiltDeg = 40, glideMs = 1000 })` returning:
  - `update(boxes, now: number)`: computes the fitted pose for `boxes`; starts a glide when the target pose is farther than the committed one; advances the glide; never commits a closer pose.
  - `resize(aspect: number, boxes)`: sets `camera.aspect`, refits, snaps without a glide, never closer.
  - `pose(): { position: [x, y, z], target: [x, y, z], distance: number, tiltDeg: number, fittedColumns: number }`.
- Produces: `fitPose(boxes, aspect, { fovDeg, room, margin, maxTiltDeg, base })` (exported, pure): the pose that frames all boxes with margin; tilt grows from the base pose's tilt (about 11.3 degrees) toward `maxTiltDeg` as distance grows; position keeps the base azimuth (`atan2(1.5, 2.0)`); when the pose would leave the room (inside `room` minus `margin` on every side and below the ceiling minus `margin`), drops the oldest box and refits; `fittedColumns` counts boxes kept.

- [ ] **Step 1: Write failing tests** (appended inspection exposes `stackCamera.pose()`, `fitPose`, and NDC projection of a cup's slot):
  - `the camera holds the art-direction view while the stack fits`: three cups landed; pose position `[1.5, 0.8, 2.0]` and target `[0, 0.30, 0]` within 1e-6.
  - `the camera rises and pulls back once the stack outgrows the view`: 60 cups; distance greater than base, `tiltDeg` greater than base and at most 40; the newest cup's projected bounds inside NDC `[-1, 1]` on both axes; a ray from the camera to the newest cup's top hits no other cup's slot box first.
  - `the camera never moves closer`: record distance at 60 cups, then `resize` to a wider aspect; distance not smaller.
  - `a narrow resize keeps the newest cup in frame` (Review Focus 2): 200 cups at aspect 1.6, then `resize(0.6)`; newest cup inside NDC; distance not smaller.
  - `the camera stays inside the room at 2,000 cups`: 2,000 cups; `|x|, |z| <= 2.7`, `y <= 2.7`; newest cup inside NDC; `fittedColumns` at least 1.
  - `the camera glides instead of cutting`: at the step that triggers a pull back, position after one 16 ms frame moved less than 20 percent of the way to the new pose.
  - `draw calls do not grow with the stack`: render 20 cold landed cups and read `renderer.info.render.calls`; render 2,000 cold landed cups; the two counts are equal.
- [ ] **Step 2: Run** the hot-cups spec. Expected: the camera cases fail.
- [ ] **Step 3: Implement** `stack-camera.js`; in `scene.js` call `stackCamera.update(stack.columnBoxes(), now)` before render and `stackCamera.resize(aspect, stack.columnBoxes())` in `onResize`. Remove the "set once and never moved" comment and say what moves it.
- [ ] **Step 4: Run** the hot-cups and interaction specs. Expected: pass, apart from baseline failures.
- [ ] **Step 5: Commit** `feat(visualizer): pull the camera back and up as the stack grows`

---

### Task 4: The showcase page

**Files:**

- Create: `apps/visualizer-3d/public/product.html`, `apps/visualizer-3d/public/product.js`
- Modify: `apps/web/src/lib/visualizer/bridge.test.ts` (message-name checks also read `product.js`)
- Test: `tests/e2e/tests/catalog-product-cup.spec.ts` (new; showcase cases)

**Interfaces:**

- Produces: `/viz/product.html` (and `http://localhost:3002/product.html`). Same importmap as `index.html` (`three@0.161.0` from esm.sh). No HUD, no `style.css`; inline style gives `html, body` zero margin, transparent background, and a full-size canvas.
- Produces (`product.js` module scope, so appended inspection can read them): `renderer` (`WebGLRenderer({ antialias: true, alpha: true })`, clear alpha 0), `camera`, `cup` (`buildEspressoGroup(ESPRESSO_PALETTE.lightBeige)`), `steam` (`buildSteamGroup()`, a sibling of `cup` placed over the rim, facing the camera), lights as in `scene.js`.
- Produces (messages): posts `{ type: "expresso:visualizer-ready" }` to the parent at boot when framed; answers `expresso:visualizer-ping` with ready. Same-origin, parent-only checks as in `scene.js`.

- [ ] **Step 1: Write failing tests**
  - `bridge.test.ts`: for `product.js`, handled names equal `[PING_MESSAGE]` and sent names equal `[READY_MESSAGE]`.
  - `catalog-product-cup.spec.ts` with `test.use({ contextOptions: { reducedMotion: "no-preference" } })` for this case: open `/viz/product.html` directly with inspection appended to `product.js`; `cup.rotation.y` after 1,000 ms of frames is between 0.38 and 0.58 radians greater than at start; `steam.visible` is true and a puff's `position.y` changes over 1,600 ms; `steam.parent !== cup`.
  - Same spec, default reduced motion: `cup.rotation.y` unchanged after 1,000 ms; steam still moves.
  - Same spec: the cup's and the steam's projected bounds lie inside NDC `[-0.9, 0.9]` at aspect 4:3 and at 16:9.
- [ ] **Step 2: Run** web unit and the new spec. Expected: fail (no `product.js`).
- [ ] **Step 3: Implement** `product.html` and `product.js`: time-based spin at `0.48` rad/s using `matchMedia("(prefers-reduced-motion: reduce)")`; `animateSteam(steam, now)` every frame; resize to the canvas's own box.
- [ ] **Step 4: Run** web unit and the new spec. Expected: pass.
- [ ] **Step 5: Commit** `feat(visualizer): add the spinning, steaming product showcase page`

---

### Task 5: The cup on the catalog card and quick view

**Files:**

- Create: `apps/web/src/components/catalog/ProductCupVisual.tsx`, `apps/web/src/lib/visualizer/product-cup.ts`, `apps/web/src/lib/visualizer/product-cup.test.ts`
- Modify: `apps/web/src/components/catalog/ProductCard.tsx`, `apps/web/src/components/catalog/ProductQuickView.tsx`
- Test: `tests/e2e/tests/catalog-product-cup.spec.ts`; re-run `frontend-certification`, `visual-integrity`, `homepage-workspace`, `catalog-copy-and-controls`

**Interfaces:**

- Consumes: `PING_MESSAGE`, `isReadyMessage`, `EMBED_PING_INTERVAL_MS`, `EMBED_READY_TIMEOUT_MS` from `bridge.ts` (Task 1).
- Produces (`product-cup.ts`): `PRODUCT_CUP_PATH = "/viz/product.html"`; `productCupSrc(category: ProductCategory): string | null` (path for `drink`, `null` otherwise).
- Produces (`ProductCupVisual.tsx`): `ProductCupVisual({ category, icon, color, iconClassName }: { category: ProductCategory; icon: LucideIcon; color: string; iconClassName: string })`. Renders the icon (`data-testid="product-visual-icon"`, `aria-hidden`) until ready; for a drink also renders `<iframe src={PRODUCT_CUP_PATH} data-testid="product-cup-iframe" title="3D cup" aria-hidden tabIndex={-1} sandbox="allow-scripts allow-same-origin" style={{ pointerEvents: "none" }}>`, invisible until ready. Pings every 500 ms until ready; after 12 s without ready it unmounts the iframe and keeps the icon. Unmounting the component unmounts the iframe.
- Produces (card markup): the visual area becomes a `relative` container holding `ProductCupVisual` and an absolutely positioned overlay `<button aria-label="View details for {name}">` that carries the category badge and the Quick View hint, so the accessible name and click target are unchanged.

- [ ] **Step 1: Write failing tests**
  - `product-cup.test.ts`: `productCupSrc("drink") === "/viz/product.html"`; `productCupSrc("food") === null`; `productCupSrc("accessory") === null`.
  - `catalog-product-cup.spec.ts` (BFF mocked as in the visualizer specs; products: one drink, one food):
    - `the drink card swaps its icon for the cup once ready`: icon visible first; then `product-cup-iframe` visible and `product-visual-icon` hidden within the drink card.
    - `the food card shows only its icon`: no `product-cup-iframe` in the food card.
    - `the drink card keeps its icon when the showcase fails` (Review Focus 3): route `**/viz/product.html` to 404; after 12.5 s (use `page.clock` to advance) the icon is visible and no iframe remains; no console error logged more than once.
    - `clicking the cup opens the quick view`: click the drink card's visual area center; the quick-view dialog opens and shows its own `product-cup-iframe`.
    - `the quick view releases its 3D context on close` (Review Focus 4): open and close the quick view 20 times; no console message matching `/Too many active WebGL contexts/`; after the last close, the page holds exactly one `product-cup-iframe` (the card's).
- [ ] **Step 2: Run** web unit and the new spec. Expected: fail.
- [ ] **Step 3: Implement** `product-cup.ts`, `ProductCupVisual.tsx`, and the card and quick-view changes. Keep the `group-hover` scale on the icon only.
- [ ] **Step 4: Run** web unit, `pnpm typecheck`, the new spec, and `frontend-certification`, `visual-integrity`, `homepage-workspace`, `catalog-copy-and-controls`. Expected: pass, apart from baseline failures. A spec that mocks `/viz/**` only for `index.html` routes `product.html` too, or the card falls back to the icon there, which those specs accept.
- [ ] **Step 5: Commit** `feat(web): show the 3D cup on the drink card and in the quick view`

---

### Task 6: Documents

**Files:**

- Modify: `docs/specs/synchronized-single-cup-order-visualizer-and-live-rain.md` (dated amendment retiring CUP-003's selection message and CUP-005, amending CUP-006's bounds and lifetime), `apps/visualizer-3d/README.md` (module map: `stack-layout.js`, `stack-render.js`, `stack-camera.js`, `product.html`/`product.js`; `rain-render.js` and `render.js` gone), `docs/visualizer/art-direction.md` (camera moves; shared-material exception for stack cups only), `apps/web/src/components/catalog/README.md`, `docs/next-steps/visualizer-surface-parity.md` (no hero difference), `docs/architecture/web-entry-point.md` (only if it names the selection message), `docs/next-steps/README.md`
- Create: `docs/next-steps/catalog-cup-and-order-stack.md` (what shipped, tests, known limits from the spec, links to the design and to the superseded simplification design)

- [ ] **Step 1:** Load the `technical-writing` skill.
- [ ] **Step 2:** `grep -rn "visualizer-selection\|rain-render\|layout/render.js\|LINGER\|hero" docs apps/visualizer-3d/README.md apps/web/src/components` and resolve every hit in a living document (historical specs and plans stay as written).
- [ ] **Step 3:** Write the amendments and the new next-steps page.
- [ ] **Step 4:** Verify: `grep -rnP "—|–" <changed docs>` prints nothing; every relative link in changed docs resolves.
- [ ] **Step 5: Commit** `docs: record the catalog cup and the order stack`

---

### Task 7: Verify on the live stack

- [ ] **Step 1:** `pnpm lint && pnpm format && pnpm typecheck && pnpm test`. Expected: all pass.
- [ ] **Step 2:** The e2e command above. Expected: no failures beyond the recorded baseline.
- [ ] **Step 3:** `./dev up full && ./dev smoke`. Expected: all checks pass, including the scene-file checks that now cover `product.html` and `product.js`.
- [ ] **Step 4:** `pnpm --filter @mini-commerce/e2e test:e2e:parity`. Expected: pass.
- [ ] **Step 5:** In a browser on the live stack: the drink card spins and steams; adding to cart adds no cup to the visualizer; placing an order drops one cup; `./dev perf:http-purchase --config 1-iteration` repeated until the stack outgrows the frame shows the camera rise and pull back with every cup still in view. Capture screenshots for the hand-over.
