# Stage narrow layout

Status: open. The homepage fits every width from 320 px up, and the scene
stays on screen when Add is pressed; the items below are what the layout
fix deliberately left out.

Spec: [`docs/superpowers/specs/2026-11-29-uat-r9-stage-narrow-layout-design.md`](../superpowers/specs/2026-11-29-uat-r9-stage-narrow-layout-design.md)

## What shipped

- Below 1200 px the catalog strip is one column (catalog, then the cart and
  checkout panel) and scrolls as one area.
- Below 768 px the scene is a band on top (35% of the stage, at least
  180 px) and the strip fills the rest. Landscape phones keep the rail.
- The shell height is `100dvh`.
- The cart drawer's "Proceed to Checkout" scrolls the checkout panel into
  view and focuses it.
- `tests/e2e/tests/stage-narrow-layout.spec.ts` checks six viewports, the
  checkout reveal, and the other sections at 390 px; the phone purchase and
  checkout specs run again.

## Open follow-ups

- **The cart drawer as the phone checkout.** On a phone the checkout panel
  sits below the catalog in the strip. Checking out inside the drawer would
  remove that scroll and make "Proceed to Checkout" the main path.
- **Camera framing for a short, wide band.** The room camera adjusts as
  the stack grows, using the band's aspect ratio. In the 390 x 844 band
  the canvas is about 360 x 217 px. Room-limit framing remains open.
  [Catalog cup and order stack](catalog-cup-and-order-stack.md#known-limits)
- **Scene cost on low-end phones.** Frame rate, battery, and WebGL context
  loss are unmeasured, and the fallback renderer has not been checked inside
  the band. The scene pauses its stream only when the tab is hidden.
- **Other sections on a phone.** Orders, Performance, and API fit the width
  under the band; their own layouts were not reviewed for phones.
- **E2e is not a CI gate.** The layout specs run locally only; the suite has
  9 known failures in other specs.
