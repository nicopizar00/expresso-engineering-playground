# UAT R13 plan rewrite design

## Status

Approved by the owner on 2026-11-29 (option A for Demo Mode data). Fixes
[UAT remediation](../../next-steps/uat-remediation.md) item R13: the
[2026-11-28 UAT run](../../uat/web-app-uat-run-2026-11-28.md) reported 13
drifts where [`web-app-uat.md`](../../uat/web-app-uat.md) describes an
earlier product.

## Why

The plan predates the one-product catalog, the one-line cart, the right-hand
scene rail, the `?tab=` URL, the "Order for" checkout, the order list tabs,
sign-in, the cup scene, and the phone layout. A run against it reports the
plan's age, not the product's defects.

## Rule

Every expected result in the plan is something the current code does, traced
to a source file, a spec, or a test. A run of the rewritten plan reports no
`[DRIFT]` line that is the plan describing an earlier product.

## Design

- Rewrite WEB-UAT-01 to WEB-UAT-14 for the current product. Each drift in
  the run's drift register gets a concrete replacement:
  - 01-2: the scene is a right-hand rail beside the active section.
  - 01-4: a section switch changes the URL to `/?tab=<section>` with no
    full page load.
  - 04-2, 05-2, 06-1, 12-3: the cart is empty or holds one Cup of Coffee
    with quantity 1 (CUP-001). A second Add is refused; the drawer has no
    quantity or remove controls; the API section's `PATCH` and `DELETE`
    on a cart line return 409.
  - 07-2: the "Order for" group (Me, Guest, Someone else) replaces the name
    field; Me is disabled until the user signs in.
  - 08-2: the list tabs are This browser and All orders, plus My account
    when signed in; All orders shows 25 rows and Load more.
  - 09-3: the API section's "Order - Lookup" card returns 404 for
    `does-not-exist`, and `/orders/does-not-exist` returns the 404 page.
  - 10-4: Demo Mode reads a web-side fixture (7 products in USD, a 3-line
    Cart Filled cart); the banner says "Using mock data". The plan expects
    the fixture as it is.
  - 11-2: the label reads "Simulated Data" and the animation toggle reads
    Live or Paused. "Order Lookup Pressure" stays: `GET /orders/:id` still
    exists.
  - 13-2, 14-2: Add shows one hero cup, Place Order drops one falling cup,
    the standalone page's status reads `live (sse) · N objects`, and the
    embedded stage shows a Connected badge.
- Add WEB-UAT-15 (sign in as a demo account, the hot coffee banner, Order
  for Me, My account) and WEB-UAT-16 (phone and tablet widths).
- Preconditions start the stack with `ORDER_COOL_DOWN_SECONDS=30` so the
  run sees the Hot to Cold flip instead of skipping it.
- The demo password stays in [`login.md`](../../next-steps/login.md); the
  plan links to it.
- Move the 2026-05-29 execution log, its drift register, failure detail,
  visualizer findings, and verdict unchanged into
  `docs/uat/web-app-uat-run-2026-05-29.md`; the plan keeps a list of runs.
- Validation: run the rewritten plan in Chromium through Playwright and
  record `docs/uat/web-app-uat-run-2026-11-29.md`.

## Approaches

- **A, the plan expects Demo Mode's fixture as it is (chosen).** R13 stays a
  documentation change; aligning the fixture with the one-cup domain becomes
  tracker item R14.
- **B, align the fixture inside R13.** Changes `mock-data.ts` and the tests
  that rely on the 7-product fixture; it turns a plan rewrite into a product
  change.

## Non-goals

- Changing product copy or behavior, including the Live toggle label and the
  Demo Mode fixture (R14).
- Automating the plan; e2e coverage lives in `tests/e2e`.
