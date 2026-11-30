# Web app UAT run: 2026-11-29

Browser run of the rewritten [`web-app-uat.md`](web-app-uat.md), WEB-UAT-01
to WEB-UAT-16, driven through Playwright in Chromium. It validates the plan
rewrite (UAT remediation R13).

Verdict: the plan now describes the product. The run found four wording
errors in the rewritten plan, all fixed in the same change, and none of the
13 drifts of the [2026-11-28 run](web-app-uat-run-2026-11-28.md). The
product passes the commerce flow at desktop, tablet, and phone widths, with
five defects: the embedded scene stops drawing falling cups after the BFF
restarts, a second Add gives a misleading "try again", the API section's
order lookup starts on a fixture ID, and two copy errors.

## Environment

- Commit `47764a5` plus the plan corrections recorded below; Docker Compose
  5.6.0 on macOS; Chromium through the Playwright MCP server; 1440 x 900
  unless a case names another size.
- Stack: the plan's start command, with `ORDER_COOL_DOWN_SECONDS=30`. The BFF
  reported a 30-second window (`coolsAt - placedAt` of `ord_14434`).
- `./dev smoke`: 24 of 24 checks passed.
- Data: the database held 14,447 orders after the run, which placed
  `ord_14434` to `ord_14442`.
- Evidence: measurements and canvas pixel samples were taken in the session;
  screenshots are not committed.

## Results

```text
[PASS]  01-1 - The header shows the Expresso wordmark, Catalog, Orders, Performance, API, Demo, Sign in, the API status badge ("API Online"), and the cart button; no Admin link (`NEXT_PUBLIC_PRISMA_STUDIO_URL` unset).
[PASS]  01-2 - The wordmark is near-white on the dark header and readable; "Sign in" is one line (81 x 25 px).
[PASS]  01-3 - The scene is a 420 x 807 px rail at the right and keeps its place through every switch.
[PASS]  01-4 - Switches give `/?tab=catalog`, `orders`, `performance`, `dev`; the logo returns to `/?tab=catalog`; a window marker survived (no full page load); no console error.
[PASS]  01-5 - The cart drawer opens from the header, closes with Close and with Escape, and focus returns to the cart button both times.
[PASS]  02-1 - Orders, Performance, and API each return to `/?tab=catalog` through the header; no section has a footer.
[PASS]  02-2 - Loading `/?tab=orders` shows Orders; Back returns to `/?tab=performance`, the section before it.
[PASS]  03-1 - One card, Cup of Coffee, with a DRINK label, its description, 1.80 EUR, and Add; the badge reads "1 product".
[PASS]  03-2 - The tabs read All 1, Drinks 1, Food 0, Accessories 0, and filter the grid.
[PASS]  03-3 - Food and Accessories show "No food available" and "No accessories available"; the styled "View all products" button returns to All.
[FAIL]  03-4 - The Food empty state's description reads "There are no food in the catalog right now."
[DRIFT] 03-5 - The plan wrote the price as "EUR 1.80"; the card shows "1.80 EUR". Fixed in the plan.
[PASS]  04-1 - Quick view opens from the card image and shows Drink, Cup of Coffee, SKU-ESP-01, the description, 1.80 EUR, and Add to Cart, with no quantity controls; it closes with Close and with Escape.
[PASS]  04-2 - Add to Cart closes the dialog and the header count becomes 1.
[FAIL]  04-3 - The cart button's accessible name reads "Shopping cart with 1 items".
[DRIFT] 04-4 - The plan said the card title opens quick view; only the image's Quick View overlay does. Fixed in the plan.
[PASS]  05-1 - A second Add is refused and the header count stays 1.
[FAIL]  05-2 - The refusal reads "Could not add to cart. Please try again.", but retrying can never succeed while the cart holds the cup; Add stays enabled.
[PASS]  05-3 - The drawer lists Cup of Coffee, "Qty: 1", 1.80 EUR, the subtotal, Proceed to Checkout, and the in-memory note; its only buttons are Close cart and Proceed to Checkout.
[PASS]  05-4 - Proceed to Checkout closes the drawer, stays on `/?tab=catalog`, focuses `#checkout`, and Place Order is in view (y 339).
[PASS]  06-1 - After a reload the header count is still 1.
[PASS]  06-2 - After `docker compose restart bff` and a reload the count is 0 and the panel reads "Cart is empty", with its hint to add the product.
[PASS]  07-1 - The panel shows Order Summary (1 item, Cup of Coffee, "Qty: 1", 1.80 EUR, Total) and "Order for" with Me disabled ("Sign in to order for yourself."), Guest selected, and Someone else.
[PASS]  07-2 - Someone else shows the recipient field; Place Order with it empty shows "Enter a username (3-32 chars) or an email" and stays on Catalog.
[PASS]  07-3 - Place Order as Guest opens `ord_14434` in Orders after 216 ms with "Order placed successfully!" and Hot; the header count returns to 0.
[PASS]  08-1 - The tabs are This browser and All orders; `ord_14434` is the first row of both, Hot, labeled guest.
[PASS]  08-2 - All orders shows 25 rows; Load more makes 50 rows, all distinct.
[PASS]  08-3 - The detail shows Placed At, Last Updated, Total, Order Items, and the badge; its only button is Back to orders.
[PASS]  08-4 - The badge turned Cold at 01:27:55.3 UTC without a reload; the order was placed at 01:27:24.8 and the BFF reports `coolsAt` 30 s later.
[PASS]  08-5 - Back to orders, Catalog, then Orders lands on the list in the All orders tab last used.
[PASS]  09-1 - The empty drawer reads "Your cart is empty" with a styled Browse Products link that closes the drawer and returns to Catalog (`/`).
[PASS]  09-2 - "Order - Lookup" shows ERROR (404) "order does-not-exist not found" for `does-not-exist` and OK with the order for `ord_demo`.
[PASS]  09-3 - `/orders/does-not-exist` returns HTTP 404 and the page "404 This page could not be found." inside the app header.
[FAIL]  09-4 - "Order - Lookup" starts with `ord_sample_001`, a Demo Mode fixture ID; the live BFF answers 404 for it.
[PASS]  10-1 - Demo shows "Demo Mode - Using mock data. Backend not required." with Disable, and the banner survives a reload.
[PASS]  10-2 - Catalog shows the fixture: 7 products from 2.50 to 45.00 USD.
[PASS]  10-3 - Each scenario shows right after it is picked: Loading State a skeleton (30 placeholders) for about 3 s; Empty State "No products available" and "This browser has not placed any orders yet"; API Error "Failed to load products, GET /products -> HTTP 500" with Try Again; Cart Filled a 3-line, 6-item cart at 21.25 USD; Checkout Fail "An unexpected error occurred. Please try again."; Happy Path the 7 fixture products.
[PASS]  10-4 - Disable removes the banner and Catalog shows Cup of Coffee at 1.80 EUR.
[PASS]  11-1 - Performance is labeled "SIMULATED DATA" and says it "does not represent live telemetry, real Grafana data, or actual k6 execution results."
[PASS]  11-2 - Browsing Load, Checkout Spike, Mixed User Journey, Catalog Stress, Order Lookup Pressure, and Error Injection each start (the KPI and service cards change) and stop.
[PASS]  11-3 - The animation toggle reads Live, then Paused, then Live.
[PASS]  11-4 - The Data Sources panel reads MOCK; expanded, it lists k6 Reports, Metrics, CI Artifacts, and Storage as potential adapters.
[DRIFT] 11-5 - The plan described an integration panel listing k6 reports as planned; the section has a collapsed Data Sources panel. Fixed in the plan.
[PASS]  12-1 - `GET /health` shows OK (status ok); `GET /products` lists Cup of Coffee (`prod_espresso`, 1.80 EUR).
[PASS]  12-2 - "Cart - Add Item" offers only Cup of Coffee; `POST /cart/items` returns the line `ci_002`, and `GET /cart` shows it.
[PASS]  12-3 - `PATCH` and `DELETE` on `ci_002` return 409 ("once selected, only Place Order is allowed", "removal is not allowed once the cup is selected"); `GET /cart` still shows the line.
[PASS]  12-4 - "Checkout" `POST /orders` places `ord_14435` and the cart is empty afterwards; "Orders - Mine" lists `ord_14435` first.
[PASS]  13-1 - The iframe `src` is `/viz/index.html?embed=1` and the stage header shows Connected.
[PASS]  13-2 - `/viz/index.html` and `/viz/scene.js` return 200; the standalone page at `http://localhost:3002` reads `live (sse) · 0 objects`.
[PASS]  13-3 - With an empty cart the embedded canvas holds 11 distinct colors (the empty room).
[PASS]  13-4 - Open Standalone links to `http://localhost:3002` in a new tab.
[PASS]  13-5 - The iframe is the same DOM node after Catalog, Orders, Performance, API, and Catalog.
[PASS]  14-1 - 200 ms after Add the embedded canvas goes from 11 to 26 distinct colors (38 at peak): the foreground cup appears without Reload.
[PASS]  14-2 - After Place Order the foreground cup leaves within 1.1 s (back to 11 colors); the standalone tab draws one falling cup from 1.9 s to 4.2 s.
[FAIL]  14-3 - The embedded scene draws no falling cup (0 changed pixels over 6 s) for orders placed after the BFF restart in 06-2; after Reload it draws one (1,539 changed pixels moving down the canvas). Reproduced with a second restart: the standalone tab drew the cup, the embedded scene did not.
[PASS]  14-4 - Reload redraws the room with no foreground cup.
[PASS]  15-1 - The dialog has Sign in and Register tabs; signing in as `ana` closes it, the header shows `ana` and a Sign out button, and Orders opens on My account next to This browser and All orders.
[PASS]  15-2 - Signed in, "Order for" selects Me; Place Order opens `ord_14440` with "Order placed successfully!" and Hot, and My account lists it first.
[PASS]  15-3 - The banner reads "☕ 1 hot coffee" and counts down (0:29, then 0:26); View opens Orders on My account.
[PASS]  15-4 - The banner disappears 30.8 s after the order was placed.
[PASS]  15-5 - After Sign out the header shows Sign in, Orders shows This browser and All orders, and "Order for" selects Guest with Me disabled.
[DRIFT] 15-6 - The plan checked "Order for" after Sign out without a cup in the cart, which the panel needs to show the choices. Fixed in the plan, which now places that cup as Guest.
[PASS]  16-1 - 390 x 844: the scene is a 362 x 263 px band on top, the catalog (354 px wide) below it, Add at y 780 without scrolling; the page is 844 px tall and 390 px wide, so it neither scrolls nor overflows.
[PASS]  16-2 - After Add the header count is 1, the band's canvas goes from 12 to 32 distinct colors (the cup), and the iframe stays in view.
[PASS]  16-3 - From Orders (through the menu), the drawer's Proceed to Checkout shows Catalog, focuses `#checkout`, and Place Order is in view; the order places.
[PASS]  16-4 - Orders, Performance, and API each fit 354 px under the band with no sideways overflow.
[PASS]  16-5 - 844 x 390: the scene is a 420 px rail on the right; Add sits below the fold and scrolls into view inside the strip while the page stays at scroll 0.
[PASS]  16-6 - 1024 x 768: the rail is on the right; the catalog (554 px) sits above the checkout panel in one column.
```

Summary: 59 passed / 5 failed / 4 drifted / 0 skipped

Runtime: 00:10:40, from the stack start to the last case.

## Failure detail

| ID | Browser action | Expected | Actual | Cause | Fix |
| --- | --- | --- | --- | --- | --- |
| 14-3 | Restart the BFF (06-2), then place an order | One falling cup in the embedded scene | No falling cup until Reload; the standalone page draws it | Not traced: the embedded scene stays `live (sse)` after the restart, and its foreground cup still reacts to Add | Find why the embedded scene's falling cups stop after its stream reconnects |
| 05-2 | Add while the cart holds the cup | A message that the cart already holds the cup | "Could not add to cart. Please try again."; Add stays enabled | `ProductCard` shows one message for every add error (`apps/web/src/components/catalog/ProductCard.tsx:73`); the BFF's 409 says the cart already holds the one allowed cup | Say the cart already holds the cup, or disable Add while it does |
| 09-4 | Open the API section's "Order - Lookup" | A starting ID the live BFF knows, or none | `ord_sample_001`, which returns 404 | The card starts from the Demo Mode fixture ID (`apps/web/src/components/sections/DevSection.tsx:956`) | Start empty or from an order the page has loaded |
| 03-4 | Catalog, Food | Correct copy | "There are no food in the catalog right now." | The description adds the filter noun to "There are no" (`apps/web/src/components/catalog/ProductCatalogGrid.tsx:119`) | Reword so it reads for both "food" and "accessories" |
| 04-3 | Read the cart button's accessible name with one item | "Shopping cart with 1 item" | "Shopping cart with 1 items" | A fixed plural in the label (`apps/web/src/components/system/AppShell.tsx:198`) | Use `countLabel` as the visible copy does |

## Drift register

| ID | Recommendation |
| --- | --- |
| 03-5 | Done: the plan writes prices as the app shows them, "1.80 EUR". |
| 04-4 | Done: the plan opens quick view from the card image. |
| 11-5 | Done: the plan checks the Data Sources panel. |
| 15-6 | Done: the plan adds the cup after Sign out and places it as Guest. |
