# UAT R14 Demo Mode fixture design

## Status

Approved by the owner on 2026-12-06. Fixes
[UAT remediation](../../next-steps/uat-remediation.md) item R14, the drift
10-4 found in the [2026-11-28 UAT run](../../uat/web-app-uat-run-2026-11-28.md).

## Why

Demo Mode shows a shop the live app can never show. Its fixture
(`apps/web/src/lib/api/mock-data.ts`) holds 7 products in USD, a Cart Filled
cart of 3 lines and 6 items, a cart that merges repeated adds and accepts
quantity changes and removals, and a sample order `ord_sample_001` in USD.
The live shop has one product in EUR and a one-cup cart
([CUP-001](../../specs/synchronized-single-cup-order-visualizer-and-live-rain.md#cup-001-strict-one-product-catalog)),
and its seeded order is `ord_demo`.

## Design

- Catalog: one product, the one `apps/bff/prisma/seed.ts` seeds:
  `prod_espresso`, `SKU-ESP-01`, "Cup of Coffee", "The one orderable product
  in this slice.", drink, 180 EUR minor units. Fixture money defaults to EUR.
- Cart: the mock client (`mockApi` in `expresso-api.ts`) applies the BFF's
  rules in the BFF's order, with the BFF's messages:
  - add with a quantity other than 1: 400 "quantity must be exactly 1";
  - add while the cart holds a line: 409 "cart already holds the one allowed
    cup; place the order or wait for it to clear", so the R16 refusal
    message shows in Demo Mode;
  - add of an unknown product: 404;
  - quantity change or removal of a line that exists: 409; of a line that
    does not: 404.
  The fixture adds exactly one line and no longer merges, updates, or
  removes lines.
- Cart Filled: the cup alone, one line, quantity 1, 1.80 EUR.
- Sample order: a copy of the seeded `ord_demo` (Demo Customer, Espresso x2
  and Cookie x1, 5.60 EUR, placed 2026-05-14T12:00:00Z) replaces
  `ord_sample_001`, so a lookup of `ord_demo` works in both modes.
  `getSampleOrderId` is removed; nothing has called it since R16.
- Demo Guide copy: Happy Path "1 product, checkout success included"; Cart
  Filled "The cup pre-added to cart".

## Testing

- Vitest, `apps/web/src/lib/api/mock-api.test.ts`, through `expressoApi`
  with `NEXT_PUBLIC_DEMO_MODE=true`: the catalog is the seeded product; Cart
  Filled holds the cup alone; a second add answers 409; a quantity of 2
  answers 400; a quantity change and a removal answer 409; `ord_demo` is
  found.
- e2e, `tests/e2e/tests/demo-scenarios.spec.ts`: Demo Mode shows Cup of
  Coffee at 1.80 EUR; a second Add shows "Your cart already holds a cup.
  Place the order before adding another."; Cart Filled names the cart
  button "Shopping cart with 1 item".
- Browser, on the rebuilt web image: WEB-UAT-10, whose Expected lines name
  the new data.

## Non-goals

- The e2e network fixtures (`tests/e2e/fixtures/commerce-api.ts` and the
  products each spec passes in), which hold their own USD products.
- The "0.00 USD" total `CartProvider` shows before a cart loads; it is live
  code, not the fixture.
