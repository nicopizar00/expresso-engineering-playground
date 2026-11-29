# UAT R7 and R8 design

## Status

Approved in conversation on 2026-11-28: remove the legacy `items[]` from the
visualization response (R7), and give the web stylesheet a full base reset
(R8, option B). Findings come from the
[2026-11-28 UAT run](../../uat/web-app-uat-run-2026-11-28.md); the tracker is
[uat-remediation.md](../../next-steps/uat-remediation.md).

## Why

- R7: every `GET /visualization` response and every SSE frame carries 4.8 MB,
  of which `scene` is 3 KB. The rest is `items[]`, one entry per order ever
  placed, and no client reads it. Each cart or order change sends the whole
  payload to every open visualizer.
- R8: `apps/web/app/globals.css` copies Tailwind's utility classes but not its
  base reset. Buttons keep the browser's grey background and 2px outset
  border, which makes the wordmark and the order rows unreadable. `.border`
  sets only `border-width`, so 44 elements with border classes show no border,
  and 54 inline `borderColor` styles do nothing.

## Approaches

R7 has one sensible approach: delete the field and the code that builds it.
Keeping it behind a flag would keep the cost for anyone who forgets the flag.

R8 had two:

| Approach | Fixes | Visual change |
| --- | --- | --- |
| A. Reset `button` and `fieldset` only | Wordmark, order rows, raw button borders, the "Order for" groove | Smallest; the 44 missing borders stay missing |
| B. Full base reset for every element (chosen) | Everything A fixes, and every `border` class renders as written | Subtle 1px borders appear on cards and dividers |

B was chosen because it fixes the cause, the missing base layer, instead of two
of its symptoms.

## R7 design

- `VisualizationDataResponse` becomes `{ scene }`. Remove `VisualizationItem`,
  its type union, `PositionHint`, and the builders that only feed `items[]`.
  `VisualizationItemStatus` stays; the scene uses it.
- The unit tests for `items[]` go; one test asserts the response carries
  `scene` and nothing else.
- The `GET /visualization` smoke check asserts a non-empty `scene.products`
  and the absence of `items`. Smoke keeps 23 checks.
- The API reference loses its compatibility section; the EOC-2 row and the
  certification doc stop describing `items[]` as current.

## R8 design

- The universal rule gains `border-width: 0`, `border-style: solid`, and
  `border-color: var(--border)`, as Tailwind's base layer does.
- `button`, `input`, `select`, and `textarea` inherit font; buttons also
  inherit color and get a transparent background.
- `fieldset` keeps `min-width: 0`; `legend` loses its padding.
- An end-to-end check in `tests/e2e/fixtures/visual-ui.ts` asserts a plain
  button is transparent with no border, and a `.border` element draws a 1px
  solid border. It runs in the desktop visual-integrity test.

## Non-goals

- Paging orders (R6). The scene still sorts every order in memory per frame.
- Other UAT findings (R9 to R13).

## Left to the builder

- Inputs keep the browser's text color unless a component sets one; the
  browser pass checks every input for contrast after the reset.
