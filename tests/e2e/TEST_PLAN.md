# Expresso Playwright test plan

## Application metadata

- Target URL: `E2E_BASE_URL` with fallback to `http://localhost:3100`.
- Authentication: no login required for storefront flows.
- Stack observed in repo: Next.js 14, React 18, Node/BFF APIs through `/api/bff`.
- Test language: TypeScript with Playwright.
- First automation slice: MVC-01, Catalog to cart to checkout to order detail.

## Most valuable cases

| Rank   | Flow                                                                      | Business value                                 | Primary success signal                                                   |
| ------ | ------------------------------------------------------------------------- | ---------------------------------------------- | ------------------------------------------------------------------------ |
| MVC-01 | Catalog browse -> add to cart -> checkout -> order detail                 | Direct revenue path and core product proof     | Shopper can place an order and see its Hot/Cold temperature              |
| MVC-02 | My orders / All orders -> order detail (read-only)                        | Retention and operational trust after purchase | User can find their order and see its Hot/Cold temperature               |
| MVC-03 | Health and Load tests tabs -> Grafana dashboards                         | System observability                           | Each tab embeds its provisioned dashboard                                |

## MVC-01 flow map

1. Open Product Catalog.
2. Confirm product list and category filters render.
3. Add an in-stock product to the cart.
4. Open the cart drawer and verify line item, quantity, and subtotal.
5. Continue to checkout from the cart drawer.
6. Verify checkout summary and disabled submit state before required input.
7. Enter customer name and place order.
8. Land on order detail with success banner, customer, total, line items, and a `Hot` temperature badge.
9. Open My orders and confirm the new order is listed; switch to All orders and confirm `ord_demo` and the new order are listed.

## MVC-01 edge cases

| Risk area         | Edge case                                   | Expected behavior                                                | Automation approach                          |
| ----------------- | ------------------------------------------- | ---------------------------------------------------------------- | -------------------------------------------- |
| Catalog API       | `GET /products` fails or returns empty      | Error or empty state with recovery path                          | Planned negative spec with route fulfillment |
| Cart mutation     | Add-to-cart request fails                   | Cart count does not increment; user-facing error should be added | Planned after toast/error UX exists          |
| Cart state        | Cart is empty on direct `/checkout` visit   | Checkout redirects or shows empty-cart guidance                  | Planned direct checkout spec                 |
| Form validation   | Customer name is blank                      | `Place Order` remains disabled                                   | Covered in MVC-01 spec                       |
| Checkout API      | Network drop during `POST /orders`          | User remains on checkout and sees retryable error                | Covered with `route.abort()`                 |
| Checkout API      | 400 or 409 response                         | Domain-specific alert shown                                      | Planned API-status matrix                    |
| Responsive layout | Mobile viewport cannot access cart/checkout | Same journey works on mobile Chrome profile                      | Covered in MVC-01 spec                       |

## Coverage matrix

| Area                   | Happy path     | Negative path              | Responsive      | Network mocking                             |
| ---------------------- | -------------- | -------------------------- | --------------- | ------------------------------------------- |
| Catalog                | MVC-01         | Planned API empty/error    | Desktop, mobile | `GET /products`                             |
| Cart drawer            | MVC-01         | Planned mutation failure   | Desktop, mobile | `GET /cart`, `POST /cart/items`             |
| Checkout               | MVC-01         | Blank name, network drop   | Desktop, mobile | `POST /orders`                              |
| Order detail           | MVC-01         | Planned not found failure  | Desktop, mobile | `GET /orders/:id`, `GET /orders/:id/status` |
| Orders my/all lists    | MVC-02 planned | Empty list                 | Desktop, mobile | `GET /orders?owner=session`, `GET /orders`  |
| Grafana dashboards     | MVC-03         | Health 503 on both tabs    | Desktop, mobile | Grafana health, dashboard API and iframe     |

The frontend certification spec also checks that bookmarks for `?tab=performance` and `?tab=dev` open Catalog.

## Risk analysis

- The E2E package currently has a placeholder Playwright setup. The scripts below assume `@playwright/test` and a future `playwright.config.ts` are wired in `tests/e2e`.
- Tests mock `/api/bff` at the browser boundary for deterministic CI. A smaller nightly suite should also run against the real Docker stack to catch contract and infrastructure drift.
- The product cards have strong accessible names for add-to-cart buttons, but repeated item names across page regions can become ambiguous. Specs scope assertions to drawer, checkout, or order regions where possible.
- Orders are final once placed (hot, then cold after the cool-down); there are no order actions. "All orders" is visible to every visitor in the playground, while "My orders" is scoped to the anonymous session cookie. A production app would need real ownership and staff authorization.

## Execution model

Recommended CLI once Playwright is installed in `tests/e2e`:

```bash
pnpm --filter @mini-commerce/e2e exec playwright test tests/checkout-happy-path.spec.ts --workers=4
```

Recommended config traits for the next iteration:

- `fullyParallel: true`
- projects for Desktop Chrome and Mobile Chrome
- `baseURL: process.env.E2E_BASE_URL ?? "http://localhost:3100"`
- `trace: "retain-on-failure"`, `screenshot: "only-on-failure"`, `video: "retain-on-failure"`
- `webServer` that starts `pnpm pg:dev` or targets an already running stack
