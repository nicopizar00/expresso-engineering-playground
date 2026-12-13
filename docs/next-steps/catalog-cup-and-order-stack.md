# Catalog cup and order stack

Drink cards and quick views show a spinning, steaming Classic Espresso.
The room fills with cups from placed orders observed during the page session.

The [catalog cup and order stack design](../superpowers/specs/2026-12-13-catalog-cup-and-order-stack-design.md)
supersedes the foreground hero and cup linger in the
[visualizer simplification design](../superpowers/specs/2026-12-10-visualizer-simplification-design.md).
The [spec amendment](../specs/synchronized-single-cup-order-visualizer-and-live-rain.md#amendment-2026-12-13)
defines the stack bounds and lifetime.

## Catalog showcase and order scene

- The transparent [showcase](../../apps/visualizer-3d/public/product.html)
  draws its cup and steam independently of the room and its data feed.
  Reduced motion stops the spin while steam keeps moving.
  [Showcase renderer](../../apps/visualizer-3d/public/product.js) ·
  [Catalog embed and fallback](../../apps/web/src/components/catalog/README.md)
- The room adds cups from SSE and polling snapshots and deduplicates by
  `orderId`. Columns fill across the floor in a spiral. The top cup in
  each column can steam, and a reload starts an empty stack.
  [Stack renderer](../../apps/visualizer-3d/public/layout/stack-render.js) ·
  [Slot layout](../../apps/visualizer-3d/public/layout/stack-layout.js)
- The stack uses [shared cup resources](../visualizer/art-direction.md#material-rules).
  The [room camera](../visualizer/art-direction.md#silhouette-test) adjusts
  as the stack grows. Both room surfaces follow the same
  [parity rule](visualizer-surface-parity.md).

## Tests

- [Stack browser tests](../../tests/e2e/tests/visualizer-hot-cups.spec.ts)
  cover landing, top-cup steam, cooling, retention, the cap, and backlog
  timing. They also cover camera framing and glide, and compare draw calls
  at 20 and 2,000 cups.
- [Scene interaction tests](../../tests/e2e/tests/visualizer-interaction.spec.ts)
  cover readiness, reload, baseline and reconnect deduplication, transport
  fallback and takeover, and bursts observed across snapshots.
- [Catalog browser tests](../../tests/e2e/tests/catalog-product-cup.spec.ts)
  cover showcase animation and framing, readiness and icon fallback,
  the food icon, and quick-view opening and context release.
  [URL unit tests](../../apps/web/src/lib/visualizer/product-cup.test.ts)
  cover drink and non-drink categories.
- [Live surface parity](visualizer-surface-parity.md#live-verification)
  compares the embedded and standalone stacks. The updated live test
  awaits a run against the running stack.

## Known limits

- The payload carries only the newest ten orders. Orders that fall out
  of the window during a burst between snapshots add no cup. Page load
  does not backfill orders, and the baseline only seeds seen IDs. An
  older order absent from the baseline can still add a cup if a later
  update brings its unseen ID into the window. `orderAggregates.totalCount`
  is the historical total.
  [BFF projection](../../apps/bff/src/modules/visualization/visualization.service.ts) ·
  [Baseline handling](../../apps/visualizer-3d/public/layout/stack-render.js)
- A landed cup in a partial column can sit behind full columns. The
  40-degree tilt cap and room ceiling prevent a clear view of a short
  column behind full ones. The newest cup stays in frame and visible
  while falling. The camera looks down on full column tops during normal
  fitting. At the room limit near the cap, the fallback prioritizes the
  newest cup's framing and may see a full column top from slightly below.
  [Camera fit](../../apps/visualizer-3d/public/layout/stack-camera.js)
- At an aspect ratio of about 0.6, the room clamp and the rule that the
  camera never moves closer can clip older columns from about 142 cups,
  even where a fresh fit would show them. This remains open.
  [Camera fit](../../apps/visualizer-3d/public/layout/stack-camera.js)
- The renderer spawns at most one cup per frame. A 100-cup backlog lands
  within five seconds at 60 fps. Below about 20 fps it misses that bound.
  Low-frame-rate throughput remains open.
  [Spawn loop](../../apps/visualizer-3d/public/layout/stack-render.js) ·
  [Backlog test](../../tests/e2e/tests/visualizer-hot-cups.spec.ts)
- Each drink card uses one iframe and one WebGL context. A catalog with many
  drinks would need a shared renderer or lazy embeds.
  [Catalog iframe](../../apps/web/src/components/catalog/ProductCupVisual.tsx) ·
  [Showcase context](../../apps/visualizer-3d/public/product.js)
