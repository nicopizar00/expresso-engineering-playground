# UAT R16 small UI defects design

## Status

Approved by the owner on 2026-12-06 (option A: explain the one-cup rule).
Fixes [UAT remediation](../../next-steps/uat-remediation.md) item R16, found
in the [2026-11-29 UAT run](../../uat/web-app-uat-run-2026-11-29.md) (03-4,
04-3, 05-2, 09-4).

## Why

- 05-2: a second Add, on the catalog card or in quick view, shows "Could not
  add to cart. Please try again." The BFF refuses it with a 409 because the
  cart already holds the one allowed cup
  (`apps/bff/src/modules/cart/cart.service.ts`), so a retry cannot succeed
  until the order is placed or the cart clears. Both add handlers show one
  message for every failure.
- 09-4: the API section's "Order - Lookup" card starts with `ord_sample_001`,
  the Demo Mode fixture ID, which the live BFF answers with 404.
- 03-4: the empty Food category reads "There are no food in the catalog right
  now."
- 04-3: the cart button's accessible name reads "Shopping cart with 1 items".

## Design

- A pure helper `addToCartFailure(err)` in
  `apps/web/src/lib/api/add-to-cart-failure.ts` returns
  `{ message, refreshCart }`. A 409 gives "Your cart already holds a cup.
  Place the order before adding another." and `refreshCart: true`; any other
  failure gives "Could not add to cart. Please try again." and `false`.
- `ProductCard` and `ProductQuickView` show the helper's message and call the
  cart's `refreshCart()` when it says so, so the header count and the drawer
  show a cup the page had not loaded (one added in another tab). Add stays
  enabled; the BFF decides what the cart holds.
- The lookup card's Order ID field starts empty with a placeholder, and
  `GET /orders/:id` is disabled while the trimmed ID is empty, since an empty
  ID would request `/orders/`. The card sends the trimmed ID.
- The empty category description reads "The catalog has no food right now."
  (and the same for drinks and accessories).
- The cart button's name uses `countLabel`: "Shopping cart with 1 item",
  "Shopping cart with 0 items".

## Approaches

- **A, explain the rule (chosen).** The refusal says why and what to do
  next, and the page catches up with the cart. The UAT plan already expects
  a refusal with a message (WEB-UAT-05). Costs one helper and a second cart
  request after a refusal.
- **B, disable Add while the cart holds the cup.** Prevents the refusal, but
  the page's cart can be stale: a BFF restart empties the cart, the
  reservation expires after an hour, another tab places the order, and the
  cart is not refetched on focus. A stale cart would leave Add disabled until
  a reload, and a second tab still needs the 409 message.

## Testing

- Vitest, `apps/web/src/lib/api/add-to-cart-failure.test.ts`: a 409 gives
  the cup message and a refresh; a 500 and a network error give the retry
  message and no refresh.
- e2e specs that assert the cart button's name expect "1 item".
- Browser, on the rebuilt web image: rerun WEB-UAT-03, 04, 05, and 09; their
  Expected lines name the new copy.

## Non-goals

- The Demo Mode fixture, `getSampleOrderId`, and the mock cart's missing
  one-cup rule (R14).
- Showing the reservation expiry, or refetching the cart on focus.
