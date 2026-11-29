# UAT R9 stage narrow layout design

## Status

Approved by the owner on 2026-11-29 after an LLM council review. Fixes
[UAT remediation](../../next-steps/uat-remediation.md) item R9, found in the
[2026-11-28 UAT run](../../uat/web-app-uat-run-2026-11-28.md) (extra-1).
Supersedes the "Mobile/tablet layout for the new stage" non-goal of the
[homepage visualizer stage design](2026-09-10-homepage-visualizer-stage-design.md).

## Why

The homepage stage puts a fixed 380 px cart column and a 420 px scene rail
beside the catalog, and the catalog only gets the remaining width. Measured
catalog width by viewport: 0 px from 320 to 768 px wide, 44 px at 900,
168 px at 1024, 424 px at 1280, 584 px at 1440. On a phone the product
cannot be added, and the cart column is clipped under the scene rail.

## Rule

The scene is on screen when the visitor presses Add, at every width. The
page tagline ("Browse, add, and watch the counter react") depends on it:
Add posts the `selected` phase into the scene, which spawns the hero cup;
Place Order posts `ordered`. The page itself never scrolls; content that
does not fit scrolls inside the strip.

## Design

Two width rules in `apps/web/app/globals.css`, both keyed to the viewport
width. At 768 px and wider the rail is a fixed 420 px, so the strip width is the
viewport width minus 468 px, and a viewport rule is equivalent to a rule on
the strip width; browser zoom and split-screen windows change the CSS
viewport width, so they follow the same rules.

- **Strip rule, viewport below 1200 px.** The catalog strip becomes one
  column: catalog, then the cart and checkout panel. The strip is the
  single scroll area (`overflow-y: auto`, rows sized to content), so the
  catalog and the panel never overlap. 1200 px is where the strip reaches
  about 720 px, enough for a 280 px product card, the 380 px panel, and
  the gaps.
- **Stage rule, viewport below 768 px** (the header's mobile breakpoint).
  The stage stacks vertically: the scene becomes a band on top (35% of the
  stage height, at least 180 px), and the strip fills the rest. Landscape
  phones are wider than 767 px, so they keep the rail beside a one-column
  strip instead of a band about 136 px tall.
- The shell height is `100dvh`, with `100vh` as the fallback, so mobile
  browser toolbars do not clip the bottom of the stage.
- The cart drawer's "Proceed to Checkout" switches to the Catalog section,
  then scrolls the checkout panel into view (`block: "nearest"`) and moves
  focus to it, once the panel is rendered. On a stacked strip the panel
  sits below the catalog, so switching sections alone leaves it out of
  view.

Measured with the rules applied to the running stack:

| Viewport | Scene | Strip | Catalog width | Add visible without scrolling |
|---|---|---|---|---|
| 390 x 844 | band | one column | 354 px | yes |
| 844 x 390 | rail | one column | 374 px | no, reachable by scrolling the strip |
| 768 x 1024 | rail | one column | 306 px | yes |
| 1024 x 768 | rail | one column | 554 px | yes |
| 1280 x 720 | rail | two columns | 424 px | yes |
| 1440 x 900 | rail | two columns | 584 px | yes |

Orders, Performance, and API already use a one-column strip; at 390 px they
fit the band layout with no horizontal overflow.

## Approaches

- **A, scene band on top, content scrolls inside the strip (chosen).** Keeps
  the scene on screen at Add and keeps the page from scrolling.
- **B, stack and let the page scroll, scene last.** Least CSS, but the scene
  is off screen when Add spawns the cup, which breaks the rule above.
- **C, hide the scene on phones.** Removes the main feature on the device
  where a first visit often happens.

The council also weighed a container query on the strip; a container
cannot restyle itself, so it needs an extra wrapper element for the same
result as the viewport rule.

## Testing

- E2e at 390 x 844, 844 x 390, 768 x 1024, 1024 x 768, 1280 x 720, and
  1440 x 900: no page scroll, no horizontal overflow, catalog at least
  280 px wide, the expected scene and strip arrangement, Add clickable, and
  the scene iframe inside the viewport after Add.
- E2e at 390 x 844: "Proceed to Checkout" from the Orders section brings
  Place Order into view and focuses the panel.
- E2e at 390 px: Orders, Performance, and API have no horizontal overflow.
- The skipped phone purchase test and the removed Mobile Chrome checkout
  profile run again.
- On the running stack, a canvas pixel sample confirms the scene paints in
  the band at 390 x 844. Headless screenshots of the WebGL canvas can come
  out blank, so a screenshot alone is not evidence.

## Non-goals

Each has an entry in [stage narrow layout follow-ups](../../next-steps/stage-narrow-layout.md):

- Using the cart drawer as the phone checkout instead of the in-page panel.
- Reframing the scene camera for a short, wide band.
- Scene cost on low-end phones (frame rate, battery, WebGL context loss)
  and the fallback renderer inside the band.
- Layout polish for Orders, Performance, and API beyond fitting the width.
- Running the e2e suite in CI.
