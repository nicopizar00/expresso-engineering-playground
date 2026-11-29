# Web app UAT run: 2026-11-28

Browser run of [`web-app-uat.md`](web-app-uat.md), WEB-UAT-01 to WEB-UAT-14,
driven through Playwright in Chromium. It closes the five browser checks the
2026-05-29 run skipped (UAT remediation R4).

Verdict: the commerce journey works end to end in a browser: browse, add,
check out, see the order, watch the scene react. It is not acceptable as is.
The All orders tab freezes the page for 47 s, every visualizer update moves
4.8 MB, native button styles make the wordmark and the order rows unreadable,
and the catalog disappears at phone width. The plan itself has drifted from the
product in 13 places.

## Environment

- Commit `1adb938`, Docker Desktop on macOS, Chromium through the Playwright
  MCP server, viewport 1440 x 900 (one check at 390 x 844).
- Stack: `docker compose --profile web --profile viz -f infra/docker/compose.yaml up -d --build --wait bff web visualizer-3d`.
  `--build` was needed because `./dev up` reuses existing images, and the
  visualizer image predated the fixed-camera commit `60843fd`.
- Data: the database held 14,378 orders before the first browser order.
- Evidence: screenshots and measurements were taken in the session; the
  screenshots are not committed.

## Results

```text
[PASS]  env-1 - bff, web, visualizer-3d, and postgres started healthy from freshly built images.
[PASS]  smoke-1 - `./dev smoke` passed 23 of 23 checks; `/viz/index.html` and `/viz/scene.js` returned 200 through the web app.
[PASS]  01-1 - `/` loads; the header offers Catalog, Orders, Performance, API, Demo, Sign in, API status, and cart; the visualizer stage is visible.
[DRIFT] 01-2 - The visualizer stage is a right-hand rail beside the section, not pinned above it.
[PASS]  01-3 - Catalog, Orders, Performance, API, and the logo switch sections with no full page load; the logo returns to Catalog.
[DRIFT] 01-4 - The URL changes to `/?tab=<section>` on every switch; the plan says it stays `/`.
[PASS]  01-5 - The cart drawer opens from the header and closes with its Close button and with Escape; focus returns to the cart button.
[FAIL]  01-6 - The Expresso wordmark is unreadable: near-white text (rgb 250) on the browser's default button grey (rgb 239).
[FAIL]  01-7 - The "Sign in" label wraps onto two lines at 1440 px.
[PASS]  02-1 - Every section returns to Catalog through the header; no section has a footer.
[PASS]  03-1 - The catalog renders one card (Cup of Coffee) with category marker, description, price, and Add.
[PASS]  03-2 - Drinks, Food, Accessories, and All filter the grid; Food and Accessories show an empty state with "View all products".
[FAIL]  03-3 - Copy: the badge reads "1 products"; the empty states read "No foods available" and "No accessorys available".
[PASS]  04-1 - Quick view shows name, SKU, description, price, and Add to Cart; Add closes it and the header count becomes 1.
[DRIFT] 04-2 - Quick view has no quantity controls; the cart holds one line of quantity 1.
[PASS]  05-1 - The drawer lists the line, quantity, subtotal, Proceed to Checkout, and the in-memory notice; Proceed closes the drawer and shows the inline checkout.
[DRIFT] 05-2 - The drawer has no increase, decrease, or remove controls; the BFF rejects quantity changes and removal once a product is selected.
[DRIFT] 06-1 - Quantity clamps (1 to 20) and removal do not apply to the one-line cart.
[PASS]  07-1 - Place Order as Guest switches to the Orders detail with a success alert and a Hot badge; the cart count returns to 0.
[DRIFT] 07-2 - There is no "Your Name" field; an "Order for" group (Me, Guest, Someone else) replaces it.
[FAIL]  07-3 - The "Order for" fieldset renders the browser's default groove border.
[PASS]  08-1 - The new order is listed under "This browser" with a Hot badge; its detail is read-only; Back to orders, then Catalog, then Orders lands on the list.
[DRIFT] 08-2 - The list tabs are "This browser" and "All orders", not "My orders".
[FAIL]  08-3 - Order rows are unreadable: near-white order ID and price on the browser's default button grey.
[FAIL]  08-4 - All orders renders all 14,379 orders: switching to it blocked the page for 47 s and built 359,582 DOM nodes; `GET /orders` returns 5.9 MB.
[SKIP]  08-5 - The Hot to Cold flip was not waited for.
[PASS]  09-1 - The empty drawer explains what to do next.
[FAIL]  09-2 - "Browse Products" renders as bare text, and clicking it leaves the drawer open.
[DRIFT] 09-3 - The Orders section has no "Look Up Order" form; `/orders/<id>` returns the Next.js 404 page, not a 500.
[PASS]  10-1 - Demo shows the Demo Mode banner, survives a reload, and Disable turns it off.
[PASS]  10-2 - With Checkout Fail selected, Place Order shows "An unexpected error occurred. Please try again."
[FAIL]  10-3 - Loading State, Empty State, API Error, and Cart Filled change nothing on screen until an unrelated refetch: Catalog keeps 7 products and the cart stays at 0.
[DRIFT] 10-4 - Demo data (7 products in USD, a 3-line cart) no longer matches the domain (1 product in EUR, a 1-line cart).
[PASS]  11-1 - Performance is labeled simulated, states that it is not live telemetry, Grafana, or k6, and every scenario starts and stops; the animation toggle switches between Live and Paused.
[DRIFT] 11-2 - The label reads "Simulated data", not "Mock Data"; the animation toggle reads "Live"; one scenario is "Order Lookup Pressure", a removed feature.
[PASS]  12-1 - `GET /health`, `GET /products`, and `GET /cart` show their responses.
[FAIL]  12-2 - "Cart - Add Item" posts `prod_espresso_001` and gets 404, while its select shows Cup of Coffee (`prod_espresso`).
[DRIFT] 12-3 - Update and remove by item ID do not apply: cart lines cannot change once selected.
[PASS]  13-1 - The iframe loads `/viz/index.html?embed=1`, Open Standalone links to `http://localhost:3002`, and the iframe stays the same DOM node across every section switch.
[DRIFT] 13-2 - The scene no longer draws cubes, spheres, and markers in status colors: at rest it is an empty grey room ("live (sse) · 0 objects"); the hero cup shows this browser's selection, and a smaller cup falls for each new order.
[FAIL]  13-3 - `GET /visualization` and every SSE frame carry 4.8 MB: the legacy `items[]` (the product plus all 14,378 orders) takes 5.3 MB of JSON and no client reads it; `scene` takes 3 KB.
[PASS]  14-1 - Adding to cart shows the hero cup; the SSE frame with a new order arrives 342 ms after Place Order; a cup falls and lands 2.5 s to 4 s after the frame, without Reload.
[DRIFT] 14-2 - There is no cart marker; the falling cup is small and low in contrast against the grey room.
[FAIL]  extra-1 - At 390 px wide the catalog region is 0 px wide, so the product cannot be reached; the visualizer rail is 108 px wide.
```

Summary: 19 passed / 11 failed / 13 drifted / 1 skipped

Runtime: 00:13:17

## Failure detail

| ID               | Browser action                                        | Expected                         | Actual                                                                   | Cause                                                                                                                                                                                                                        | Fix                                                               |
| ---------------- | ----------------------------------------------------- | -------------------------------- | ------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------- |
| 08-4             | Orders, then All orders                               | A usable list                    | 47 s blocked main thread, 359,582 DOM nodes                              | The BFF keeps every order in memory (`apps/bff/src/modules/orders/orders.service.ts:89`) and `GET /orders` returns all of them; `OrdersSection` renders every row (`apps/web/src/components/sections/OrdersSection.tsx:161`) | Page `GET /orders` and the list                                   |
| 13-3             | Any cart or order change                              | A small scene frame              | 4.8 MB per frame to every open visualizer                                | `apps/bff/src/modules/visualization/visualization.service.ts:192` still builds the legacy `items[]` from every order; `scripts/pg/smoke.py:297` is its only reader                                                           | Remove `items[]`; point the smoke check at `scene`                |
| 01-6, 07-3, 08-3 | Look at the header, the checkout form, the order list | Themed controls                  | Browser defaults: `buttonface` grey, 2px outset borders, fieldset groove | `apps/web/app/globals.css:3` resets margin and padding only; no `button` or `fieldset` reset has ever existed                                                                                                                | Reset `button` and `fieldset` background, border, color, and font |
| extra-1          | Open `/` at 390 x 844                                 | Catalog above or below the scene | Catalog region 0 px wide                                                 | Not traced                                                                                                                                                                                                                   | Give the stage a narrow-viewport layout                           |
| 10-3             | Demo Guide: pick a scenario, open Catalog             | The scenario's state             | Cached data from before the pick                                         | The scenario is module state (`apps/web/src/lib/api/mock-data.ts:49`) and nothing revalidates the SWR cache                                                                                                                  | Revalidate every SWR key when the scenario changes                |
| 12-2             | API: Cart - Add Item, POST                            | 201 with the line                | 404 `product prod_espresso_001 not found`                                | The initial state is a retired ID (`apps/web/src/components/sections/DevSection.tsx:745`); a select with one option never fires `onChange`                                                                                   | Start from the first loaded product                               |
| 09-2             | Empty drawer: Browse Products                         | A button that closes the drawer  | Bare text; the drawer stays open                                         | `.btn` and `.btn-primary` are not defined in `globals.css`; `EmptyState` renders a `Link` when `href` is set and drops `onClick` (`apps/web/src/components/system/EmptyState.tsx:112`)                                       | Style the action and call `onClick` on the link                   |
| 01-7, 03-3       | Look at the header and catalog                        | Correct copy, one-line labels    | "Sign in" on two lines; "1 products"; "No accessorys available"          | Not traced for the wrap; naive plurals for the copy                                                                                                                                                                          | Fix the plurals; keep the label on one line                       |

## Drift register

Each drift is the plan, or the demo content, describing an earlier product.
One recommendation covers most of them: rewrite WEB-UAT-01 to WEB-UAT-14 for
the current product before the next run.

| ID                     | Recommendation                                                                                |
| ---------------------- | --------------------------------------------------------------------------------------------- |
| 01-2                   | Describe the stage as a right-hand rail.                                                      |
| 01-4                   | Expect `/?tab=<section>` and no full page load.                                               |
| 04-2, 05-2, 06-1, 12-3 | Replace quantity, clamp, and removal steps with the one-line cart rules.                      |
| 07-2                   | Replace "Your Name" with the "Order for" choices.                                             |
| 08-2                   | Use "This browser" and "All orders".                                                          |
| 09-3                   | Drop the "Look Up Order" steps; check that `/orders/<id>` returns a 404 page.                 |
| 10-4                   | Align the demo catalog and cart with the domain, or say in the banner that demo data differs. |
| 11-2                   | Expect "Simulated data"; rename the "Live" toggle and the "Order Lookup Pressure" scenario.   |
| 13-2, 14-2             | Replace the cube, sphere, marker, and color checks with hero-cup and falling-cup checks.      |
