# Web app UAT: value and navigation

Manual user acceptance test for the mini-commerce web app as the single
browser entry point at `http://localhost:3000`.

The plan checks whether a person can understand the app, move around it, and
complete the commerce flow: browse the one product, select it, place the
order, find the order, and watch the 3D scene react. It is manual coverage:
clicks, typing, and what the browser shows. It is not a performance test and
not the automated e2e suite (`tests/e2e`).

## Scope

- One route, `/`. Catalog, Orders, Performance, and API are sections of that
  page; a section switch changes the URL to `/?tab=<section>` without a full
  page load. Checkout is the panel beside the catalog; there is no footer.
- The 3D scene is always mounted beside the active section: a right-hand rail
  on desktop, a band above the section below 768 px.
- Same-origin service access from the web app: `/api/bff/*` and `/viz/*`.
- Domain rules the plan relies on:
  - The catalog holds one product, Cup of Coffee, at 1.80 EUR. The cart is
    empty or holds one Cup of Coffee with quantity 1; once selected, the only
    product action is Place Order
    ([CUP-001](../specs/synchronized-single-cup-order-visualizer-and-live-rain.md#cup-001-strict-one-product-catalog)).
  - Orders persist in PostgreSQL. The cart lives in BFF memory per browser
    session and resets when the BFF restarts.
  - An order is Hot for the cool-down window after it is placed, then Cold
    ([order temperature](../next-steps/order-temperature.md)).
  - The Performance section is simulated and must not imply live telemetry.
  - Demo Mode reads a web-side fixture that mirrors the live shop: the
    seeded product, a cart of at most one cup with the BFF's refusals, and
    the seeded order `ord_demo`.
  - The scene reads `GET /visualization/events` and is never remounted by a
    section switch.
- Contracts, telemetry, and k6 are outside this plan.

## Status format

Use the reporting format of [`walkthrough-uat.md`](walkthrough-uat.md), with
`<case>-<check>` as the step ID (for example `05-2`):

```text
[PASS]  05-2 - <one-line summary>
[FAIL]  05-2 - expected <X>, got <Y>
[DRIFT] 05-2 - <observation>
[SKIP]  05-2 - <reason>
```

At the end of a run, print:

```text
Summary: <P> passed / <F> failed / <D> drifted / <S> skipped
Runtime: <hh:mm:ss>
```

Then include:

- Failure detail: every `[FAIL]` with the browser action, the expected
  result, the actual result, and the cause when it was traced.
- Drift register: every `[DRIFT]` with a one-sentence recommendation.

A `[DRIFT]` means this plan no longer describes the product. A product defect
is a `[FAIL]`, even when the plan's wording predicted it.

Record each run in its own file next to this plan, named
`web-app-uat-run-<date>.md`, and add it to [Runs](#runs).

## Preconditions

- The repo is cloned and the runner's working directory is the repo root.
- Docker Desktop or Docker Engine is running.
- Start the stack from freshly built images with a 30-second cool-down, so
  the Hot to Cold flip happens during the run:

  ```bash
  ORDER_COOL_DOWN_SECONDS=30 docker compose --profile web --profile viz -f infra/docker/compose.yaml up -d --build --wait bff web visualizer-3d
  ```

  `./dev up full` reuses existing images; use it only when the images match
  the commit under test.

- Confirm smoke passes 27 of 27 checks: the 24 BFF checks, the scene files
  on port 3002 and `/viz`, which fail when the visualizer image is older than
  the working tree, and the stream through nginx on port 3002:

  ```bash
  ./dev smoke
  ```

- Browser: a desktop viewport of 1440 x 900 unless a case names another. Open
  only the web app, `http://localhost:3000`; WEB-UAT-13 opens the standalone
  visualizer in a second tab.
- Test data:
  - Seeded order ID: `ord_demo`.
  - Unknown order ID: `does-not-exist`.
  - Demo account: `ana`; the password is in
    [login.md](../next-steps/login.md#demo-accounts-seed).
- The database may hold thousands of orders from earlier runs and perf jobs;
  no case depends on the count.
- Run the cases in order. WEB-UAT-01 to WEB-UAT-14 run signed out; WEB-UAT-15
  signs in and ends signed out.
- Evidence for the scene: headless screenshots of the WebGL canvas can come
  out blank. When the canvas looks empty in a screenshot, sample its pixels in
  the page before recording a result.

## Journey 1: first impression and navigation

### WEB-UAT-01: landing page and header

Steps:

1. Open `http://localhost:3000/`.
2. Look at the first viewport.
3. Click Catalog, Orders, Performance, and API in the header, then the
   Expresso logo.
4. Click the cart button in the header; close the drawer with its Close
   button. Open it again and close it with Escape.

Expected:

- The header shows the Expresso wordmark, Catalog, Orders, Performance, API,
  Demo, Sign in, the API status badge, and the cart button. An Admin link
  appears only when `NEXT_PUBLIC_PRISMA_STUDIO_URL` is set.
- The wordmark is readable and "Sign in" fits on one line.
- The scene is a rail on the right of the active section and stays in place
  while sections switch.
- Each switch changes the URL to `/?tab=<section>` with no full page load and
  no console error; the logo returns to Catalog.
- The cart drawer opens from the header, closes both ways, and returns focus
  to the cart button.

Pass criterion: every header control works and every section is one click
from Catalog.

### WEB-UAT-02: no dead ends across sections

Steps:

1. From Catalog, open Orders, Performance, and API in turn, returning to
   Catalog through the header after each.
2. Reload the page on `/?tab=orders`, then use the browser's Back button.

Expected:

- The header alone recovers from every section; no section has a footer.
- A reload keeps the section named in `?tab=`; Back returns to the previous
  section.

Pass criterion: no section leaves the user without a path back to Catalog.

## Journey 2: catalog

### WEB-UAT-03: the product and the category filter

Steps:

1. Open Catalog.
2. Click Drinks, Food, Accessories, then All.
3. On Food, click "View all products".

Expected:

- One card, Cup of Coffee, with a Drink label, its description, the price
  1.80 EUR, and Add. The count badge reads "1 product".
- The filter tabs show counts: All 1, Drinks 1, Food 0, Accessories 0.
- Food and Accessories show an empty state ("No food available", "No
  accessories available") that reads "The catalog has no food right now."
  (or accessories), with "View all products", which returns to All.

Pass criterion: a person can find the product and filter the catalog without
the API section.

### WEB-UAT-04: quick view

Steps:

1. Click the card's image (its Quick View overlay).
2. Close the dialog with Close; open it again and close it with Escape.
3. Open it again and click Add to Cart.

Expected:

- The dialog shows the name, the SKU `SKU-ESP-01`, the description, the
  price, and Add to Cart; it has no quantity controls.
- Add to Cart closes the dialog and the header cart count becomes 1; the
  cart button's accessible name reads "Shopping cart with 1 item".

Pass criterion: quick view lets a person inspect and select the product.

## Journey 3: the one-cup cart

### WEB-UAT-05: the cart drawer

Preconditions: the cart holds the cup from WEB-UAT-04.

Steps:

1. Click Add on the catalog card again.
2. Open the cart drawer.
3. Click Proceed to Checkout.

Expected:

- The second Add is refused with "Your cart already holds a cup. Place the
  order before adding another." under the card; Add stays enabled; the
  header count stays 1.
- The drawer lists Cup of Coffee, "Qty: 1", the line total, the subtotal,
  Proceed to Checkout, and the note "Cart is in-memory and resets on BFF
  restart. Orders are persisted." It has no quantity or remove controls.
- Proceed to Checkout closes the drawer, shows Catalog, and brings the
  checkout panel into view with Place Order visible.

Pass criterion: the drawer shows the selected cup and leads to checkout.

### WEB-UAT-06: the cart survives a reload, not a BFF restart

Preconditions: the cart holds the cup.

Steps:

1. Reload the page.
2. Restart the BFF and wait for it to be healthy:

   ```bash
   docker compose -f infra/docker/compose.yaml restart bff
   ```

3. Reload the page.

Expected:

- After the first reload the header count is still 1.
- After the restart and reload the count is 0 and the checkout panel reads
  "Cart is empty".

Pass criterion: the cart behaves as its in-memory note says.

## Journey 4: checkout

### WEB-UAT-07: place an order

Steps:

1. Add the cup from the catalog card.
2. In the checkout panel, look at the "Order for" group.
3. Choose Someone else, leave the field empty, and click Place Order.
4. Choose Guest and click Place Order.

Expected:

- The panel shows the Order Summary (1 item, Cup of Coffee, "Qty: 1", the
  total) and "Order for" with Me, Guest, and Someone else. Signed out, Me is
  disabled with "Sign in to order for yourself." and Guest is selected.
- Someone else shows a username or email field; Place Order with it empty
  shows "Enter a username (3-32 chars) or an email" and places nothing.
- Place Order as Guest switches to the order's detail in Orders with "Order
  placed successfully!" and a Hot badge. The header cart count returns to 0.

Pass criterion: a person can place an order without giving a name and sees
confirmation on the same page.

## Journey 5: orders

### WEB-UAT-08: list, detail, and temperature

Preconditions: WEB-UAT-07 placed an order less than 30 seconds ago. If more
time has passed, place another guest order first.

Steps:

1. From the order detail, click Back to orders.
2. Look at the This browser tab, then switch to All orders and click Load
   more once.
3. Open the new order's row.
4. Wait on the detail until the cool-down has passed.
5. Click Back to orders, switch to Catalog, then back to Orders.

Expected:

- The tabs are This browser and All orders. The new order is the first row of
  both, with a Hot badge.
- All orders shows 25 rows; Load more appends the next 25 with no repeated
  row.
- The detail shows Placed At, Last Updated, Total, Order Items, and the
  temperature badge, with no action buttons.
- The badge turns from Hot to Cold about 30 seconds after Placed At, without a
  reload.
- Back to orders and a section round trip land on the list in the tab last
  used, not on the old detail.

Pass criterion: a person can find and open a persisted order, and returning
to Orders never traps them on a stale detail.

## Journey 6: empty and failure states

### WEB-UAT-09: empty cart and unknown order ID

Preconditions: the cart is empty.

Steps:

1. Open the cart drawer and click Browse Products.
2. In the API section's "Order - Lookup" card, enter `does-not-exist` and
   click `GET /orders/:id`; then enter `ord_demo` and click it again.
3. Open `http://localhost:3000/orders/does-not-exist`.

Expected:

- The empty drawer reads "Your cart is empty" with a styled Browse Products
  button that closes the drawer.
- The lookup's Order ID starts empty and `GET /orders/:id` is disabled
  until an ID is entered; it shows a 404 error response for
  `does-not-exist` and the order for `ord_demo`.
- The URL returns the app's 404 page, not a 500.

Pass criterion: empty and failure states explain themselves and lead back
into the app.

### WEB-UAT-10: Demo Mode and its scenarios

Steps:

1. Click Demo in the header.
2. Reload the page.
3. Open Catalog.
4. In the API section's Demo Guide, pick each scenario and open the surface
   it affects:
   - Loading State: Catalog.
   - Empty State: Catalog and Orders.
   - API Error: Catalog.
   - Cart Filled: the cart drawer.
   - Checkout Fail: the checkout panel, then Place Order.
   - Happy Path: Catalog.
5. Click Disable in the banner.

Expected:

- The banner reads "Demo Mode - Using mock data. Backend not required." and
  survives the reload.
- Catalog shows the fixture: Cup of Coffee at 1.80 EUR, as in the live
  shop; the Demo Guide describes Happy Path as "1 product, checkout success
  included" and Cart Filled as "The cup pre-added to cart".
- Each scenario shows right after it is picked, with no other action: a
  loading skeleton, empty lists, an error state with retry, a cart holding
  the cup alone (1 item, 1.80 EUR), "An unexpected error occurred. Please
  try again.", and the fixture catalog again.
- Disable removes the banner and Catalog shows Cup of Coffee again.

Pass criterion: Demo Mode is clearly labeled and every scenario can be
explored and left.

## Journey 7: performance playground

### WEB-UAT-11: simulated performance surface

Steps:

1. Open Performance.
2. Start each scenario in the selector, then Stop it.
3. Click the animation toggle twice.
4. Expand the Data Sources panel.

Expected:

- The section is labeled "Simulated Data" and states that it does not
  represent live telemetry, real Grafana data, or actual k6 execution
  results.
- The selector offers Browsing Load, Checkout Spike, Mixed User Journey,
  Catalog Stress, Order Lookup Pressure, and Error Injection; each starts and
  stops, and the KPI and service cards react.
- The toggle switches between Live and Paused.
- The collapsed Data Sources panel reads MOCK; expanded, it lists k6
  Reports, Metrics, CI Artifacts, and Storage as potential adapters, not
  active ones.

Pass criterion: a person reads the section as a simulation, not production
monitoring.

## Journey 8: developer console

### WEB-UAT-12: API cards and the cart rules

Preconditions: Demo Mode is off; the cart is empty.

Steps:

1. Open API.
2. Click `GET /health`, then `GET /products`.
3. In "Cart - Add Item", keep Cup of Coffee selected and click
   `POST /cart/items`; copy the `itemId` from the response.
4. In "Cart - View", click `GET /cart`.
5. In "Cart - Update / Remove", paste the `itemId`, click
   `PATCH /cart/items/:id`, then `DELETE /cart/items/:id`.
6. In "Checkout", click `POST /orders`.
7. In "Orders - Mine", click `GET /orders?owner=session`.

Expected:

- Each card shows its response: health OK; the catalog with Cup of Coffee
  (`prod_espresso`); the new cart line; the cart holding that line.
- `PATCH` and `DELETE` return 409 errors that say the cup can only be placed
  as an order; `GET /cart` still shows the line.
- `POST /orders` places a guest order and empties the cart; "Orders - Mine"
  lists it first.

Pass criterion: a developer can inspect the BFF from the API section and see
the one-cup rules enforced.

## Journey 9: 3D scene

### WEB-UAT-13: embedded scene and standalone link

Steps:

1. In the browser's dev tools, find the scene's iframe.
2. Open `http://localhost:3000/viz/index.html` and
   `http://localhost:3000/viz/scene.js` in a second tab, then
   `http://localhost:3002`.
3. Back in the app, click Open Standalone.
4. Switch Catalog, Orders, Performance, API, Catalog, and check the iframe
   element after each switch.

Expected:

- The iframe `src` is `/viz/index.html?embed=1`, not a direct `:3002` URL,
  and the stage header shows a Ready badge.
- Both `/viz` files return 200. The standalone page shows its status line as
  `live (sse)`.
- With an empty cart the embedded room has no hero cup.
- Open Standalone opens `http://localhost:3002`.
- The iframe is the same DOM node after every switch.

Pass criterion: the scene is embedded through the web app and survives every
section switch.

### WEB-UAT-14: the scene follows the cart and new orders

Preconditions: WEB-UAT-13 passes; the standalone tab stays open.

Steps:

1. In Catalog, click Add.
2. Wait 35 s without touching the page, then place the order as Guest.
3. Watch the embedded stage and the standalone tab.
4. Click Reload in the stage header.
5. Wait 35 s without touching the page. In a second browser window (a
   private window, so it has its own cart), add the cup and place the order.
6. Watch the first window's embedded stage.

Expected:

- Within a second of Add, one Cup of Coffee appears in the foreground of the
  embedded scene, without Reload.
- After Place Order the foreground cup leaves, and one smaller cup falls and
  lands in both the embedded scene and the standalone tab within a few
  seconds, without Reload.
- Reload redraws the room with no foreground cup and no falling cup.
- The second window's order drops one smaller cup in the first window's
  embedded scene within a few seconds. The 35 s wait does not change this:
  the scene's stream outlives a quiet spell.

Pass criterion: the scene reacts to selecting and ordering the cup, and to
another visitor's order after a quiet spell, without a manual reload.

## Journey 10: accounts

### WEB-UAT-15: sign in, order for yourself, sign out

Steps:

1. Click Sign in; sign in as `ana`.
2. Look at the header and the Orders section it opens.
3. In Catalog, add the cup, keep Me selected, and click Place Order.
4. Look at the banner under the header; click its View.
5. Wait until the order cools.
6. Click Sign out. Add the cup, look at "Order for", and place the order as
   Guest, so the cart is empty for WEB-UAT-16.

Expected:

- The dialog has Sign in and Register tabs. After signing in, the header
  shows `ana` and Sign out, and Orders opens on a My account tab next to This
  browser and All orders.
- Signed in, "Order for" selects Me. Place Order opens the detail with "Order
  placed successfully!" and the order is listed under My account.
- The banner reads "☕ 1 hot coffee" and counts down to the cool-down; View
  opens Orders on My account.
- The banner disappears once no order of `ana` is hot.
- After Sign out the My account tab is gone, and "Order for" selects Guest
  with Me disabled.

Pass criterion: a person can sign in, order for themselves, follow the hot
coffee, and sign out.

## Journey 11: narrow screens

### WEB-UAT-16: phone and tablet widths

Steps:

1. At 390 x 844, open `/` and add the cup from the catalog card.
2. Open the menu button, choose Orders, open the cart drawer, and click
   Proceed to Checkout. Place the order as Guest.
3. Open Orders, Performance, and API from the menu.
4. At 844 x 390, open `/` and scroll the catalog area to Add.
5. At 1024 x 768, open `/`.

Expected:

- 390 x 844: the scene is a band above the catalog; the catalog and Add are
  visible without scrolling; the page itself never scrolls and nothing
  overflows sideways. After Add, the header count is 1 and the cup shows in
  the band.
- Proceed to Checkout from Orders shows Catalog with Place Order in view.
- Orders, Performance, and API fit the width under the band.
- 844 x 390: the scene stays a rail on the right; the catalog, then the
  checkout panel, scroll inside the strip and Add is reachable.
- 1024 x 768: the rail stays on the right; the checkout panel sits below the
  catalog in one column.

Pass criterion: the commerce flow works on a phone with the scene on screen
when Add is pressed
([stage narrow layout](../superpowers/specs/2026-11-29-uat-r9-stage-narrow-layout-design.md)).

## Runs

- 2026-11-29, browser through Playwright:
  [web-app-uat-run-2026-11-29.md](web-app-uat-run-2026-11-29.md).
- 2026-11-28, browser through Playwright:
  [web-app-uat-run-2026-11-28.md](web-app-uat-run-2026-11-28.md).
- 2026-05-29, shell only:
  [web-app-uat-run-2026-05-29.md](web-app-uat-run-2026-05-29.md).
