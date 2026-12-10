# Visualizer simplification

Status: done (2026-12-10).

Spec: [`docs/superpowers/specs/2026-12-10-visualizer-simplification-design.md`](../superpowers/specs/2026-12-10-visualizer-simplification-design.md).
It supersedes the visitor's own cup and the sample scene label of
[`2026-12-06-sse-liveness-own-cup-design.md`](../superpowers/specs/2026-12-06-sse-liveness-own-cup-design.md),
and the checkout motion of the hero cup.

## What changed

The architecture stayed (nginx scene in an iframe, BFF snapshot and SSE
stream, polling); the behaviour inside it got smaller.

- **Hero:** one still cup while the visitor's cart holds the cup
  (`apps/visualizer-3d/public/layout/render.js`). It leaves on the render
  after Place Order succeeds: the cart provider empties its cached cart when
  that cart is the submitted one, then refetches
  (`apps/web/src/lib/cart/cleared-cart.ts`). No spin, no spawn animation, no
  move toward the camera. A selection that is not a drink shows no hero.
- **Rain:** every placed order reaches the scene through the snapshots, the
  visitor's own included. Steam, the 0.9 s linger, and the bounds are in
  [Order temperature](order-temperature.md#hot-and-cold-cups-in-the-scene).
- **Readiness:** while the embed loads, the Web App pings the scene every
  500 ms; the scene's ready answer sets the badge to **Ready**
  (`apps/web/src/lib/visualizer/bridge.ts`). This also fixes the embed
  that showed "Visualizer unavailable" when the iframe loaded before the
  page hydrated. The k6 `browser-purchase` check expects `Ready`.
- **Transport:** a poll still in flight when a stream snapshot arrives is
  dropped. A failed first load leaves an empty stage with the status
  `offline`; status strings carry no object counts.
- **Removed:** the order-placed message and `order-placed.ts`, the offline
  fallback scene and its label, the non-drink cube with `STATUS_COLORS` and
  `desaturateHex`, `objects/scene-meshes.js`, and the separate animator loop.

The scene contract is unchanged: the smoke check and the k6 HTTP scenarios
read it.

## Open follow-ups

- An open but silent stream is still not detected:
  [SSE liveness](sse-liveness.md).
- Scene fields the visualizer does not read (`orderAggregates`, `cart`,
  `latestActivityAt`, and most order fields) stay until their other readers
  move.

Tests: `tests/e2e/tests/visualizer-interaction.spec.ts`,
`tests/e2e/tests/visualizer-hot-cups.spec.ts`,
`apps/web/src/lib/visualizer/bridge.test.ts`,
`apps/web/src/lib/cart/cleared-cart.test.ts`.
