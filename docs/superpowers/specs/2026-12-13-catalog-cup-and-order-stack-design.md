# Catalog cup and order stack design

## Status

Proposed 2026-12-13. Behaviour, camera, room, and cost decisions approved
by the owner in conversation; the build approach is the author's pick, and
points marked "author's call" are the author's.

## Outcome

The catalog's drink card shows a live 3D cup in place of the flat coffee
icon: the PS1 Classic Espresso, spinning slowly, always steaming. The
visualizer stops previewing the cart. It shows only placed orders, and
each one adds a cup to a growing record of what happened while the page
was open: cups stack into columns, columns fill the floor, nothing leaves,
and the camera pulls back once the record outgrows the frame.

## Why

The owner asked for three changes:

- the catalog card should show the cup in 3D, reusing the spinning hero
  the scene had before the still hero replaced it, with the hot effect;
- the visualizer should show placed orders only, not a preview of the
  cart;
- placed-order cups should stack and never leave the visualizer.

The stack is a record of what happened while the visitor watched, not a
tally of every order the store has taken. It starts empty on each page
load and does not survive a reload.

## Goals

- One 3D cup on every drink card in the catalog and in the quick-view
  dialog, drawn by the visualizer's own cup and steam modules.
- No cup in the scene for a cart, a selection, or anything short of a
  placed order.
- Every order first seen after the baseline snapshot adds exactly one cup
  that stays for the life of the page.
- The newest cup is always in frame as it lands. The whole record stays
  in frame at the art-direction camera while it fits, then at a camera
  that rises and pulls back, for as long as that camera stays inside the
  room.
- The scene stays smooth at the full 2,000-cup record.

## Non-goals

- No change to the BFF, the scene payload, the endpoints, or the polling
  and SSE retry intervals.
- No persistence of the stack across reloads, tabs, or surfaces.
- No count label, counter bar, or other new scene object.
- No 3D for food or accessory cards; they keep their icons.

## Anti-goals

- A cup that leaves the scene for any reason other than the safety cap's
  refusal to add more (see [Stack](#stack)).
- A second Three.js scene implementation inside the web app (CUP-007 in
  the [cup spec](../../specs/synchronized-single-cup-order-visualizer-and-live-rain.md)).
- A camera jump: every camera change is a glide.
- A camera outside the room: walls, ceiling, or the floor's edge must
  never show as seen from outside.
- A catalog card that is blank or broken when the visualizer service is
  down.

## Design

### Catalog cup

- `apps/visualizer-3d/public/` gains a second entry, `product.html` with
  its own module (`product.js`), served by the same nginx container on
  port 3002 and through the web app's `/viz` proxy. It imports
  `objects/espresso-cup.js`, `objects/steam.js`, and `materials.js`; it
  does not import `scene.js`, the room, the transport, or the rain
  renderer.
- It draws one Classic Espresso at the default `ESPRESSO_CFG` with
  `ESPRESSO_PALETTE.lightBeige`, as the old hero did, and one steam group
  over the rim that animates for as long as the page runs. There is no
  room, floor, grid, or data feed.
- The steam is not a child of the spinning cup: its puffs are flat quads
  and would turn edge-on as the cup spins. It sits over the rim and faces
  the camera (author's call).
- The cup spins about its vertical axis at a time-based rate equal to the
  old hero's 0.008 rad per frame at 60 fps (0.48 rad/s), so the speed does
  not depend on the display's refresh rate. With
  `prefers-reduced-motion: reduce` the cup stands still; the steam keeps
  animating.
- The camera frames the cup and its steam inside the card's 4:3 visual
  area with margin. The page background is transparent so the card's own
  background (`var(--secondary)`) shows through.
- The page uses the same readiness handshake as the scene: it posts
  `expresso:visualizer-ready` to its parent once at boot and answers
  `expresso:visualizer-ping` with it, both same-origin only.
- `ProductCard.tsx` renders, for a `drink` product only, an iframe of
  `/viz/product.html` in the visual area. The category icon stays visible
  until the iframe answers ready, then gives way to it. If no ready arrives
  within the timeout the web app already uses for the scene embed (12 s),
  the icon stays and the iframe is removed. The iframe takes no pointer
  events, so a click anywhere on the visual area still opens the quick
  view, and the category badge and Quick View hint stay on top. An iframe
  cannot sit inside the visual area's `<button>`, so that area is
  restructured: the embed sits beside an overlay that stays the
  accessible quick-view button (author's call).
- `ProductQuickView.tsx` shows the same embed in place of its drink icon,
  with the same fallback.
- One shared web component owns the iframe, the ping loop, the ready
  check, the timeout, and the fallback, so the card and the dialog cannot
  drift. It reuses `isReadyMessage` and `PING_MESSAGE` from
  `apps/web/src/lib/visualizer/bridge.ts`.

### Scene: placed orders only

- The foreground hero goes: `layout/render.js`'s hero, `setSelection`,
  and the `expresso:visualizer-selection` handler in `scene.js`. If
  `layout/render.js` then has no remaining job, it is removed with its
  `renderScene` call.
- The web app stops computing and posting the selection:
  `VisualizerEmbed.tsx` loses its cart and products subscriptions for
  that purpose and `SELECTION_MESSAGE` leaves `bridge.ts`. The ping and
  ready handshake and the Ready badge stay as they are.
- Standalone and embedded scenes now draw the same thing for the same
  snapshots; the hero was the only difference between them (see
  `docs/next-steps/visualizer-surface-parity.md`).

### Stack

- Cups still come only from snapshots, SSE or polling, and the first
  snapshot after a page load still seeds the orders already seen without
  adding a cup. Deduplication by `orderId` stays.
- Each new cup falls onto the top of the current column and lands there.
  A column holds nine cups; the tenth starts the next column. The first
  column stands where the hero stood, so the first cups land where the eye
  already goes. Columns then fill the floor in a fixed order the builder
  chooses, under one rule: if the room limit on the camera (see
  [Camera](#camera)) ever leaves part of the stack out of frame, the cups
  out of frame are the oldest, never the newest.
- Cups never leave: the linger, the cooling removal, and the
  oldest-makes-room rule are removed.
- Steam: only the top cup of each column can steam, and it steams while
  its order is hot by the browser clock, under the existing `coolsAt`
  rules. A cup that gets another cup on top stops showing steam.
- Spawning no longer drops queued orders: the ten-entry pending cap goes.
  The 150 ms stagger stays for a single cup; a backlog drains faster, so
  that one hundred queued cups land within five seconds.
- Safety cap: 2,000 cups. Once the stack holds 2,000, later orders add no
  cup and nothing already on the floor leaves. The status line is
  unchanged.
- Cup scale stays at the rain scale (0.4), so one cup with its saucer is
  about 0.15 units tall.

### Shared stack resources

- Stack cups share their GPU resources so the full record draws cheaply:
  one material and one texture per cup part (saucer, body, handle,
  coffee) for the whole stack, and shared geometry drawn by instancing or
  an equivalent batching. The target is a draw-call count that does not
  grow with the number of cups.
- This bends the art-direction rule that every mesh owns its own material
  (`docs/visualizer/art-direction.md`, materials section), for stack cups
  only. The rule exists to prevent double disposal; stack cups are never
  disposed during the page's life, so the shared resources are created
  once and released only when the scene is torn down. The catalog
  showcase cup and any future single asset keep the rule.
- The PS1 look stays: same palette, same texture size and filtering, same
  geometry and polygon budget per cup. A stacked cup must look the same
  as today's rain cup.
- Steam stays a per-column object on the column's top cup, so at most one
  steam group per column exists.
- Each cup's state (`orderId`, column, level, falling or landed,
  steaming) lives in the stack renderer's own records rather than in a
  Three.js group's `userData`; the e2e inspection hooks read those
  records.

### Camera

- The camera starts at the art-direction view, `(1.5, 0.8, 2.0)` looking
  at `(0, 0.30, 0)`, and stays there while every landed cup fits the
  frame. The trigger is each cup's landing spot, not its position while
  falling: cups spawn above the starting frame (author's call).
- When the next landing spot would leave the frame, the camera pulls back
  and at the same time rises and tilts down, up to about 40 degrees below
  horizontal, so every column's top and each newly landing cup stay
  visible over the columns in front. Its look-at point follows the
  stack's centre. Each move is a glide over roughly one second, never a
  cut.
- The camera stays inside the room: below the ceiling and inside the
  walls, with margin. When that limit stops it before the whole stack
  fits, it holds there and the oldest cups may leave the frame (see
  [Stack](#stack)). The room does not grow.
- The camera never moves closer again during the page's life, since the
  stack never shrinks. A resize recomputes the fit at once, without a
  glide, and never brings the camera closer than the furthest position it
  has reached (author's call).
- There are still no user camera controls.

## Approaches considered

- **Showcase page in the visualizer, embedded by iframe (chosen).** Reuses
  the cup and steam modules unchanged, keeps CUP-007's single renderer,
  and degrades to the current icon when the visualizer is down. Costs one
  iframe and one WebGL context per drink card plus one for the quick view.
- **Three.js inside the Next.js app.** No iframe, but a second scene
  implementation and a second copy of the cup, which CUP-007 forbids.
- **Pre-rendered loop (animated WebP or video).** No runtime dependency,
  but it goes stale whenever the cup's design changes and needs its own
  render pipeline.

For the stack, the owner chose columns across the floor with a camera that
pulls back when the columns outgrow the frame, over one tower that grows
out of view and over one tower followed by the camera alone.

For the camera, the owner chose rising and tilting down over keeping the
shallow angle (new columns hidden behind old ones) and over shorter
columns. For the room, the owner chose holding the camera at the walls
over growing the room and over letting the camera leave it.

For the cost of 2,000 cups, the owner chose shared materials and
instancing with an art-direction amendment over a 500-cup cap with
per-mesh materials (about 2,200 draw calls at the cap); per-mesh
materials at 2,000 cups would be about 8,700 draw calls per frame.

## Constraints and known limits

- The scene payload carries only the newest ten orders. Orders pushed out
  of that window between two snapshots, orders placed before the page
  loaded, and orders in the baseline snapshot get no cup. Under heavy k6
  traffic the stack therefore undercounts; `orderAggregates.totalCount`
  stays the historical truth.
- Browsers cap live WebGL contexts per page (commonly 16). The catalog
  holds one drink today (CUP-001); a catalog with many drinks would need a
  shared renderer or lazy embeds, which this design does not build.
- At 2,000 cups the far columns are small on screen, and the camera's room
  limit may leave the oldest columns out of frame. Each cup is
  26 triangles plus 6 per column for steam, so the cap bounds the stack
  near 53,000 triangles; draw calls are bounded by the shared resources,
  not by the cup count.
- `coolsAt` is compared with the browser clock, as today.

## Tests

- Rewrite `tests/e2e/tests/visualizer-hot-cups.spec.ts` around the stack:
  hot landing on a column top, only the top cup of a column steaming, a
  covered cup losing its steam, cups present long after cooling with no
  new event, a cold order landing without steam, the tenth cup starting a
  new column, and the safety cap refusing the 2,001st cup without removing
  any.
- Rewrite `tests/e2e/tests/visualizer-interaction.spec.ts`: delete the
  hero, selection replay, checkout-motion, phase, and non-drink cases;
  keep readiness, Reload, baseline and reconnect deduplication, transport
  takeover, the malformed frame, and the stream-end cases; replace the
  burst case with "a burst of more than ten new orders adds a cup for each
  without dropping any".
- A camera test: at the art-direction view with few cups; risen and
  pulled back, with the newest cup's projected bounds inside the frame and
  its top unoccluded, once the stack outgrows the view; never closer
  again; never outside the room, even at 2,000 cups.
- A cost test: the renderer's draw calls per frame (`renderer.info`) are
  the same at 20 cups and at 2,000.
- A catalog e2e test: the drink card shows the icon, then the iframe once
  ready; it keeps the icon when `/viz/product.html` fails; a click on the
  visual area opens the quick view; food and accessory cards show icons
  only.
- `tests/e2e/tests/visualizer-surface-parity.spec.ts`: the embed and the
  standalone scene now match with no hero exception.
- Vitest for any pure helper the web side gains (for example the embed's
  ready and fallback state).
- Both visualizer e2e specs and the new catalog spec run explicitly: CI's
  e2e job does not run them.
- `./dev smoke` already compares every file under
  `apps/visualizer-3d/public/` with what port 3002 and `/viz` serve, so the
  new entry is covered without a new check.

## Documents to align

The [cup spec](../../specs/synchronized-single-cup-order-visualizer-and-live-rain.md)
(CUP-003 selection message and CUP-005 hero retired, CUP-006 bounds and
lifetime amended, all in place with a dated amendment),
`apps/visualizer-3d/README.md` (module map and the new entry),
`docs/visualizer/art-direction.md` (the camera rises and pulls back; the
shared-material exception for stack cups),
`apps/web/src/components/catalog/README.md`,
`docs/next-steps/visualizer-surface-parity.md`,
`docs/architecture/web-entry-point.md` if it names the selection message,
and the next-steps index. A new `docs/next-steps/catalog-cup-and-order-stack.md`
records what shipped and links this design and the
[visualizer simplification design](2026-12-10-visualizer-simplification-design.md)
whose hero and linger it supersedes.

## Delivery

On `feat/catalog-cup-order-stack`, in four slices, each with its tests:

1. Remove the hero and the selection message (scene and web app).
2. The stack: columns, no removal, top-cup steam, backlog draining, cap,
   shared resources, and the inspection hooks.
3. The camera: rise, tilt, pull back, and the room limit.
4. The catalog showcase page, the shared embed, the card and quick view,
   and the documents.

## Left to the builder

- Column spacing and the floor fill order, within the oldest-out-first
  rule.
- The fit calculation, the rise-and-tilt path, the room margin, and the
  easing curve for the camera.
- Instancing, merged geometry, or another batching, within the constant
  draw-call target.
- The backlog drain curve and fall speed, within the five-second bound.
- The showcase camera position and field of view.
- Component and helper names on the web side, and whether
  `layout/render.js` keeps any role.
- How the e2e tests inspect the showcase page and control time.
