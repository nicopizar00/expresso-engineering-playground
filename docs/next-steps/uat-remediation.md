# UAT Remediation

> Source: manual UAT run captured in [`../uat/web-app-uat-run-2026-05-29.md`](../uat/web-app-uat-run-2026-05-29.md)
> and the Codex findings doc (`docs/ai/codex/current-findings.md`, since removed).
> Created 2026-05-29. Confirmed against the running stack and source.

## Confirmed pending items

| ID | Confirmation |
|---|---|
| R1 | `GET http://localhost:3000/orders/ord_demo` → **500** (reproduced). BFF `GET /orders/ord_demo` → 200, so the failure is in the web route. |
| R2 | `GET http://localhost:3000/orders/does-not-exist` → **500** (reproduced). BFF returns a correct **404** for the same id; the web route crashes before handling it. |
| R3 | `pnpm pg:up full` migrates and seeds, then fails with `unknown flag: --profile` on some Docker Compose versions. `./dev up full` (bash) is unaffected. |
| R4 | Browser-only checks (header/footer nav, cart-drawer pixels, Demo Mode scenarios, `/dev` cards, 3D scene paint/color/reload) were not verified — no browser automation surface in the UAT run. |

**Root causes**

- R1 + R2 share one cause: `apps/web/app/orders/[orderId]/page.tsx` uses the
  Next.js 15 async-params API (`params: Promise<…>` + `use(params)`), but the
  app runs on Next.js 14 (`next@^14.2.0`), where `params` is a plain object.
  `React.use()` on a non-thenable throws during render → 500, before any fetch.
  Fixing param handling renders the detail page **and** lets the existing
  `PageErrorState` show the graceful not-found state for unknown ids.
- R3: `scripts/playground.mjs` spreads `--profile` flags *after* the `up`
  subcommand. Some Compose versions only accept `--profile` as a global flag
  before the subcommand. The `compose(args, { profiles })` helper already places
  it correctly; the `up` path bypasses it.

## Remediation tracks

- **Critical user-flow blockers (P0):** R1, R2.
- **Runtime / developer-workflow drift (P1):** R3.
- **Manual browser verification gaps (P2):** R4.
- **Optional visualizer follow-ups (P3):** R5 (see below).
- **Browser walkthrough findings (2026-11-28):** R6 to R13.
- **Plan rerun findings (2026-11-29):** R14 to R16.

## Tracker

| ID | UAT source | Problem | User impact | Likely cause | Proposed fix | Files | Estimate | Confidence | Risk | Validation | Status |
|---|---|---|---|---|---|---|---|---|---|---|---|
| R1 | web-app-uat.md (order detail) | `/orders/:id` returns 500 | Cannot view an order; checkout confirmation + status management unreachable | Next 15 async-params (`use(params)`) on a Next 14 app | Use Next 14 plain `params` (`params.orderId`, drop `use`) | `apps/web/app/orders/[orderId]/page.tsx` | XS (≈0.5h) | High | Low | curl `/orders/ord_demo` → 200; manual render; `pnpm typecheck`/`build` | done |
| R2 | web-app-uat.md (invalid order) | `/orders/<bad-id>` returns 500 | No graceful not-found; looks broken | Same as R1 (crash before fetch) | Fixed by R1; BFF 404 → existing `PageErrorState` | same as R1 | — (folded into R1) | High | Low | curl `/orders/does-not-exist` → 200 with not-found UI | done |
| R3 | current-findings.md (runtime drift) | `pnpm pg:up full` fails: `unknown flag: --profile` | Documented dev workflow broken on some Compose versions | `--profile` placed after `up` subcommand | Pass profiles via `compose(args, { profiles })` (global flag) | `scripts/playground.mjs` | XS (≈0.5h) | High | Low | `pnpm pg:up full` starts web+viz; no flag error | done |
| R4 | web-app-uat.md (SKIP rows) | Browser-only UX not verified | Visual confidence gap, not a known break | No browser automation in UAT run | Manual browser pass (now unblocked by R1) or wire a browser tool | n/a (manual) | M (≈half-day manual) | Medium | Low | Human walkthrough per web-app-uat.md §nav/cart/3D | done: [2026-11-28 run](../uat/web-app-uat-run-2026-11-28.md) |
| R5 | current-findings.md (visualizer) | 3D scene did not reflect live domain state without manual reload | Visualizer felt frozen after web-app mutations | Embedded viz was pull-once with manual reload; no auto-poll | Interval polling (2 s) with in-flight guard, hidden-tab pause, reload resets timer | `apps/visualizer-3d/public/scene.js`, `index.html`, `README.md` | S | High | Low | Mutate domain → scene updates ≤2 s; smoke; zero anchors | done |
| R6 | 2026-11-28 run, 08-4 | All orders renders every order (14,379 rows) | The page blocks for 47 s on a database that perf runs have filled | The BFF keeps every order in memory and `GET /orders` returns all of them; the list renders every row | Page `GET /orders` and the list | `apps/bff/src/modules/orders/orders.service.ts`, `apps/web/src/components/sections/OrdersSection.tsx`, `tests/e2e/fixtures/commerce-api.ts` | M | High | Medium: response shape changes | All orders opens in under 1 s with 14,000 orders; smoke; e2e | done |
| R7 | 2026-11-28 run, 13-3 | `/visualization` and every SSE frame carry 4.8 MB | Each cart or order change sends 4.8 MB to every open visualizer | The legacy `items[]` is built from every order; no client reads it | Remove `items[]`; point the smoke check at `scene` | `apps/bff/src/modules/visualization/visualization.service.ts`, `visualization.types.ts`, `scripts/pg/smoke.py` | S | High | Low | SSE frame under 10 KB; smoke passes | done |
| R8 | 2026-11-28 run, 01-6, 07-3, 08-3 | Native button and fieldset styles leak through | The wordmark and the order rows are unreadable; controls show raw borders | `globals.css` resets margin and padding only | Reset `button` and `fieldset` background, border, color, and font | `apps/web/app/globals.css` | XS | High | Low: recheck every button | Screenshots of the header, checkout, and order list | done |
| R9 | 2026-11-28 run, extra-1 | The catalog is 0 px wide at 390 px | The product cannot be reached on a phone | A fixed 380 px cart column and a 420 px scene rail leave the catalog only the remaining width (0 px up to 768 px wide, 168 px at 1024) | One-column strip below 1200 px; scene band on top below 768 px; Proceed to Checkout reveals the panel | `apps/web/app/globals.css`, `apps/web/app/page.tsx`, `apps/web/src/components/cart/CartDrawer.tsx` | M | High | Low | Screenshot at 390 x 844 shows the catalog and Add | done |
| R10 | 2026-11-28 run, 10-3 | Demo scenarios do not show | Loading, Empty State, API Error, and Cart Filled cannot be explored | The scenario is module state and the SWR cache is not revalidated | Revalidate SWR keys when the scenario changes | `apps/web/src/lib/api/mock-data.ts`, `apps/web/src/components/sections/DevSection.tsx` | S | High | Low | Each scenario is visible right after it is picked | done |
| R11 | 2026-11-28 run, 12-2 | Cart - Add Item posts a retired product ID | The API card cannot add the only product | The initial state is `prod_espresso_001` | Default to the first loaded product | `apps/web/src/components/sections/DevSection.tsx` | XS | High | Low | `POST /cart/items` from the card returns 201 | done |
| R12 | 2026-11-28 run, 09-2, 01-7, 03-3 | Small UI defects | Browse Products is bare text and leaves the drawer open; "Sign in" wraps; wrong plurals | `.btn` is undefined; `EmptyState` drops `onClick` on links; naive plurals | Style the action and call `onClick`; fix the plurals and the label width | `apps/web/src/components/system/EmptyState.tsx`, `apps/web/app/globals.css`, catalog and header components | S | High | Low | Screenshots | done |
| R13 | 2026-11-28 run, drift register | The UAT plan describes an earlier product | The next run reports the same 13 drifts | The plan predates the one-product catalog, the one-line cart, the rail layout, and the cup scene | Rewrite WEB-UAT-01 to WEB-UAT-14 | `docs/uat/web-app-uat.md` | M | High | Low | The next run reports no plan drift | done: [2026-11-29 run](../uat/web-app-uat-run-2026-11-29.md) |
| R14 | R13 design, 2026-11-28 run 10-4 | Demo Mode data differs from the domain | Demo Mode shows 7 products in USD and a 3-line cart that the real product can never show | The fixture predates the one-product catalog and the one-cup cart | Align the fixture with the domain: the seeded product in EUR, a one-cup cart with the BFF's refusals, a one-line Cart Filled cart, and the seeded `ord_demo` | `apps/web/src/lib/api/mock-data.ts`, `apps/web/src/lib/api/expresso-api.ts`, `apps/web/src/components/sections/DevSection.tsx`, `tests/e2e/tests/demo-scenarios.spec.ts` | S | High | Low: only `demo-scenarios.spec.ts` uses Demo Mode | Demo Mode shows one product and a one-line cart | done: [validation](#validation-results-2026-12-06-r14-demo-mode-fixture) |
| R15 | 2026-11-29 run, 14-3 | The embedded scene stops receiving orders after 30 s without a domain event, or after a BFF restart | A visitor who waits 30 s before Place Order sees no falling cup on the homepage | The `/api/bff` rewrite proxy (Next.js 14.2.35, `experimental.proxyTimeout` 30 s) drops its BFF connection when idle or when the BFF closes, and leaves the browser response open, so the EventSource never errors | Serve the stream from a route handler that ends the browser stream with the BFF stream | `apps/web/app/api/bff/visualization/events/route.ts`, `apps/web/src/lib/api/sse-proxy.ts` | S | High | Low | After 60 s idle, and after a BFF restart, an order drops a cup in the embedded scene without Reload | done: [validation](#validation-results-2026-12-02-r15-stream-proxy) |
| R16 | 2026-11-29 run, 05-2, 09-4, 03-4, 04-3 | Small UI defects | A second Add says "Please try again" though retrying cannot work; the order lookup starts on a fixture ID that 404s; "There are no food"; "Shopping cart with 1 items" | The card and quick view show one message for every add error; the lookup starts from `getSampleOrderId()`; fixed plural templates | On a 409, say the cart already holds a cup and refetch the cart; start the lookup empty, disabled until an ID is entered; fix the two plurals | `apps/web/src/lib/api/add-to-cart-failure.ts`, `apps/web/src/components/catalog/ProductCard.tsx`, `apps/web/src/components/catalog/ProductQuickView.tsx`, `apps/web/src/components/sections/DevSection.tsx`, `apps/web/src/components/catalog/ProductCatalogGrid.tsx`, `apps/web/src/components/system/AppShell.tsx` | S | High | Low | A rerun of 03, 04, 05, and 09 passes | done: [validation](#validation-results-2026-12-06-r16-small-ui-defects) |

## Prioritized implementation order

1. **R1 (+R2)** — P0, one minimal frontend change, unblocks the whole order journey.
2. **R3** — P1, one-line routing change through an existing helper.
3. **R5** — P3, owner-approved and done (visualizer interval polling).
4. **R4** — P2, manual browser walkthrough (now possible because R1 is fixed).
5. **R7**: the smallest change, and it removes 99.9% of every visualizer frame.
6. **R8**: one CSS reset makes the wordmark and the order list readable.
7. **R6**: page the orders list end to end.
8. **R11, R10, R12**: small web fixes.
9. **R9**: the phone layout.
10. **R13**: rewrite the plan, then run it again.
11. **R15**: falling cups on the homepage after 30 s quiet or a BFF restart.
12. **R16, R14**: small web fixes, then the Demo Mode fixture.

## Approval gates

- R1, R2, R3 touch only a frontend page and a dev script — no backend
  contracts, telemetry, k6, or visualizer internals. No gate.
- R5 changed visualizer internals (`scene.js`) — the owner approved this scope
  on 2026-05-29; backend contracts and the `/visualization` shape were not
  touched.

## Validation commands

```bash
pnpm typecheck
pnpm build
pnpm pg:up full              # expect web + visualizer up, no --profile error
pnpm pg:smoke                # expect 12/12
curl -s -o /dev/null -w '%{http_code}' http://localhost:3000/orders/ord_demo        # expect 200
curl -s -o /dev/null -w '%{http_code}' http://localhost:3000/orders/does-not-exist  # expect 200 (graceful not-found UI)
```

## Validation results (2026-05-29, after fixes)

- R1: `apps/web/app/orders/[orderId]/page.tsx` now uses Next 14 plain `params`
  (removed `use(params)` / `Promise` typing). `/orders/ord_demo` → **200**; SSR
  HTML is the app shell + "Loading order" (no server crash); the client fetches
  `/api/bff/orders/ord_demo` (200) and renders the detail.
- R2: `/orders/does-not-exist` → **200**; the client fetch returns 404 and the
  existing `PageErrorState` renders the graceful "Order not found" state.
- R3: `scripts/playground.mjs` now passes profile **names** through
  `compose(args, { profiles })`. `pnpm pg:up full` started bff + web + visualizer
  with no `unknown flag: --profile` error.
- Gates: `pnpm --filter @mini-commerce/web typecheck` and `build` pass;
  `pnpm pg:smoke` → 12/12.
- R5: `apps/visualizer-3d/public/scene.js` now polls `/visualization` every
  2 s (in-flight guard, hidden-tab pause, reload resets timer; HUD shows
  `polling…`/`live`/`error`/`offline`). All 5 next-steps anchors removed; the
  `/visualization` contract is unchanged.
- R4 (manual browser pass) remains open.

## Validation results (2026-11-28, browser walkthrough)

- R4: done. WEB-UAT-01 to WEB-UAT-14 ran in Chromium through Playwright:
  19 passed, 11 failed, 13 drifted, 1 skipped. The
  [run record](../uat/web-app-uat-run-2026-11-28.md) holds every result line
  and the failure detail.
- The failures are tracked as R6 to R12; the plan's drift as R13.

## Validation results (2026-11-29, R6 orders paging)

- R6: done. With 14,404 orders, `GET /orders` returns 25 orders in about
  10 KB and 11 ms (5.9 MB before). Switching to All orders renders 25 rows in
  191 ms with 1,332 DOM nodes (47 s and 359,582 nodes before); Load more
  appends the next 25 with no repeated row. Demo Mode's All orders renders
  without Load more. Smoke passes 24 of 24, including a two-page walk.
- Scaling work left out of R6 is tracked in
  [orders-scaling.md](orders-scaling.md).

## Validation results (2026-11-29, R9 stage narrow layout)

- R9: done. Follow-ups:
  [stage narrow layout](stage-narrow-layout.md).
- On the running stack at 390 x 844 the scene is a 362 x 263 px band on
  top, the catalog is 354 px wide, Add sits at y 780 without scrolling, and
  the page does not scroll. After Add, a canvas pixel sample of the band
  goes from 11 to 27 distinct colors, and the cup is visible.
- Catalog width at 320, 768, 1024, 1199, 1200, 1280, and 1440 px wide:
  284, 306, 554, 729, 344, 424, and 584 px; no region overlaps another at
  any of them, and 844 x 390 keeps the rail.
- E2e: `tests/stage-narrow-layout.spec.ts` (6 viewports, the checkout
  reveal from Orders and from Catalog, Orders, Performance, and API at
  390 px), and the phone purchase and checkout specs, which run again.

## Validation results (2026-11-29, R10 to R12)

- R10: done. Picking a Demo Guide scenario drops every cached response and
  refetches; an e2e test walks Empty State, API Error, Cart Filled, and back
  to Happy Path.
- R11: done. The "Cart - Add Item" card reads the catalog the page already
  loaded and posts the product its select shows; against the running stack
  it adds `prod_espresso` and returns the cart line.
- R12: done. "Browse Products" closes the empty cart drawer and is styled as
  a button; "Sign in" fits on one line (81 x 25 px at 1440 px); the copy
  reads "1 product", "1 item", "No food available", "No accessories
  available".

## Validation results (2026-11-29, R13 plan rewrite)

- R13: done. [`web-app-uat.md`](../uat/web-app-uat.md) covers WEB-UAT-01 to
  WEB-UAT-16 for the current product, including sign-in and narrow screens;
  the 2026-05-29 log moved to its own
  [run record](../uat/web-app-uat-run-2026-05-29.md).
- The [2026-11-29 run](../uat/web-app-uat-run-2026-11-29.md) of the
  rewritten plan: 59 passed, 5 failed, 4 drifted. None of the 13 drifts of
  the 2026-11-28 run came back; the four new ones were wording errors in the
  rewrite, fixed in the same change. The failures are tracked as R15 and
  R16; the Demo Mode fixture as R14.

## Validation results (2026-12-02, R15 stream proxy)

- R15: done. A route handler serves `GET /api/bff/visualization/events` and
  ends the browser stream when the BFF stream ends
  ([design](../superpowers/specs/2026-12-02-uat-r15-viz-stream-proxy-design.md));
  follow-ups: [SSE liveness](sse-liveness.md).
- Cause, measured with curl before the fix: through the rewrite, a stream
  quiet for 45 s missed the next frame and stayed open, and a BFF restart
  left it open and silent until the client gave up at 60 s; direct to the
  BFF the restart ended the stream after 6.8 s. A 20 s gap delivered the
  frame.
- Through `:3000` on the rebuilt image: 45 s quiet, then a cart add,
  delivers the frame; a BFF restart ends the stream after 6.3 s and a new
  stream gets a frame; 20 streams opened and then killed take the BFF's open
  connections from 2 to 22 and back to 2 within about 5 s;
  `GET /api/bff/visualization` and `GET /api/bff/products` return 200;
  `./dev smoke` passes 24 of 24. A stream quiet for 6 minutes ended after
  302.6 s, when Node's `fetch` body timeout fired (measured on the spike
  handler, which reads and aborts the BFF stream the same way).
- Browser at 1440 x 900: Add, 67 s untouched, Place Order (`ord_14445`). A
  canvas pixel sample of the embedded scene shows the foreground cup leave,
  then a cup fall: the centre of the changed pixels moves from row 1 to row
  51 of 90 between 2.2 s and 3.7 s, and the cup is gone at 4.8 s. With the
  page open, a BFF restart turned the stage status to polling, then back to
  `live (sse)` 5.2 s later; Add and Place Order (`ord_14446`) dropped a cup
  the same way (row 3 to row 52) without Reload.
- Vitest: 10 tests in `apps/web/src/lib/api/sse-proxy.test.ts`; removing
  the abort listener or the stream's `cancel` each fails one of them.

## Validation results (2026-12-06, R16 small UI defects)

- R16: done
  ([design](../superpowers/specs/2026-12-06-uat-r16-small-ui-defects-design.md)).
  A refused Add explains the one-cup rule and refetches the cart; Add stays
  enabled, and the BFF decides what the cart holds.
- Browser at `:3000` on the rebuilt image, each check on a fresh session:
  - WEB-UAT-03: tabs All 1, Drinks 1, Food 0, Accessories 0; Food and
    Accessories read "The catalog has no food right now." and "The catalog
    has no accessories right now."; "View all products" returns to All.
  - WEB-UAT-04: Add to Cart in quick view closes the dialog; the cart
    button's name goes from "Shopping cart with 0 items" to "Shopping cart
    with 1 item".
  - WEB-UAT-05: the second Add shows "Your cart already holds a cup. Place
    the order before adding another." inside the card; the name stays
    "Shopping cart with 1 item" and Add is enabled again. In quick view the
    same refusal keeps the dialog open with the same message.
  - A cup added through `POST /api/bff/cart/items` (201) while the page
    showed "0 items": the card's Add shows the same message and the name
    becomes "Shopping cart with 1 item" without a reload.
  - WEB-UAT-09: the empty drawer and Browse Products pass; the lookup's
    Order ID starts empty with `GET /orders/:id` disabled, and stays
    disabled for spaces; " does-not-exist " requests
    `/api/bff/orders/does-not-exist` and shows ERROR (404); `ord_demo`
    shows OK with the order; `/orders/does-not-exist` returns 404.
- Vitest: 3 tests in `apps/web/src/lib/api/add-to-cart-failure.test.ts`
  (409, 500, network error).
- e2e: the 9 specs that assert the cart button's name expect "1 item"; on
  the old code 3 of them failed (old name, old empty-category copy), and on
  the new code all 40 tests in the 9 specs pass. e2e does not run in CI.

## Validation results (2026-12-06, R14 Demo Mode fixture)

- R14: done
  ([design](../superpowers/specs/2026-12-06-uat-r14-demo-fixture-design.md)).
  Demo Mode holds the seeded Cup of Coffee at 1.80 EUR and the seeded
  `ord_demo`; its cart refuses a second add (409), a quantity other than 1
  (400), and a quantity change or removal (409) with the BFF's messages.
- Browser at `:3000` on the rebuilt image, WEB-UAT-10 on a fresh session:
  - The banner survives the reload; Catalog shows one card, Cup of Coffee
    at 1.80 EUR, and the badge "1 product"; the Demo Guide reads "1
    product, checkout success included" and "The cup pre-added to cart".
  - Loading State shows 30 skeleton placeholders, then the card; Empty
    State shows "No products available" and "This browser has not placed
    any orders yet"; API Error shows "Failed to load products" with Try
    Again; Cart Filled names the cart button "Shopping cart with 1 item"
    and the drawer lists Cup of Coffee, "Qty: 1", 1.80 EUR; Checkout Fail
    shows "An unexpected error occurred. Please try again.".
  - Happy Path: Add, then a second Add shows "Your cart already holds a
    cup. Place the order before adding another."; Place Order opens a Hot
    order at 1.80 EUR and empties the cart. This browser lists only that
    order; All orders lists it and `ord_demo`, Cold, 5.60 EUR. The lookup
    of `ord_demo` shows Demo Customer.
  - Disable removes the banner and Catalog shows the live Cup of Coffee.
- Vitest: 8 tests in `apps/web/src/lib/api/mock-api.test.ts`, all failing
  on the old fixture.
- e2e: `demo-scenarios.spec.ts` checks the product, the second-Add refusal,
  and the Cart Filled name; its 3 tests fail on the old fixture and pass
  on the new one.
