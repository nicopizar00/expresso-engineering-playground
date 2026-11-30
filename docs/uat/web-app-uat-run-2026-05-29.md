# Web app UAT run: 2026-05-29

Shell-only run of [`web-app-uat.md`](web-app-uat.md) as the plan stood on
2026-05-29, before the single-page app, the one-product catalog, and the cup
scene. The record below is unchanged from that run.

## Execution Log - 2026-05-29

Environment:

- Stack target requested: `pnpm pg:up full`.
- Browser automation: unavailable. The in-app browser registry returned no
  browser, and the Playwright CLI was not installed in the workspace.
- Pixel-dependent checks are therefore not claimed as executed.

Results:

```text
[DRIFT] env-1 - `pnpm pg:up full` migrated and seeded, then failed with `unknown flag: --profile`; direct Docker Compose profile invocation was used to continue.
[PASS]  env-2 - Direct Compose equivalent started bff, web, visualizer-3d, postgres, and otel-collector as healthy.
[PASS]  smoke-1 - `pnpm pg:smoke` passed all 12 smoke checks.
[PASS]  proxy-1 - `curl http://localhost:3000/api/bff/health` returned 200.
[PASS]  proxy-2 - `/api/bff/orders/ord_demo` returned 200 and `/api/bff/orders/does-not-exist` returned 404.
[PASS]  route-1 - `/` returned 200.
[PASS]  route-2 - `/cart` returned 200.
[PASS]  route-3 - `/checkout` returned 200.
[PASS]  route-4 - `/orders` returned 200.
[FAIL]  route-5 - `/orders/ord_demo` returned 500; expected an order detail page.
[FAIL]  route-6 - `/orders/does-not-exist` returned 500; expected graceful order-not-found UI.
[PASS]  route-7 - `/visualizer` returned 200.
[PASS]  route-8 - `/performance` returned 200.
[PASS]  route-9 - `/dev` returned 200.
[PASS]  viz-1 - `/viz/index.html` and `/viz/scene.js` returned 200 through the web proxy.
[PASS]  viz-2 - Standalone visualizer assets at `http://localhost:3002/` and `/scene.js` returned 200.
[PASS]  viz-3 - `/api/bff/visualization` returned 76 items: 7 catalog, 68 orders, 1 cart.
[PASS]  cart-1 - Proxy cart CRUD worked: POST added `ci_001`, PATCH set quantity 3, DELETE removed it.
[PASS]  checkout-orders-1 - Proxy checkout created `ord_067`, drained cart to 0, and order status persisted as `preparing` after manage + reload.
[SKIP]  manual-1 - Header/footer click navigation was not browser-executed because no browser automation surface was available.
[SKIP]  manual-2 - Rendered layout and cart drawer pixels were not verified because no browser automation surface was available.
[SKIP]  manual-3 - Demo Mode scenario pixels were not verified because no browser automation surface was available.
[SKIP]  manual-4 - `/dev` card interactions were not browser-executed because no browser automation surface was available.
[SKIP]  manual-5 - 3D scene painting, color coding, and reload reactivity were not visually verified because no browser automation surface was available.
```

Summary: 16 passed / 2 failed / 1 drifted / 5 skipped

Runtime: not measured end-to-end; shell execution ran during the 2026-05-29
session after full-stack startup.

## Drift Register

- `[DRIFT] env-1`: `pnpm pg:up full` fails on this Docker Compose version
  because `targetToProfiles()` returns literal `--profile` flags and `up()`
  passes them after the `up` subcommand. Recommendation: return profile names
  from `targetToProfiles()` and pass them through the existing `compose(...,
  { profiles })` helper, or otherwise place profile flags before `up`.

Resolution update on 2026-05-29:

- `[RESOLVED] env-1`: `scripts/playground.mjs` now returns profile names from
  `targetToProfiles()` and passes them through `compose(..., { profiles })`, so
  Docker Compose receives `--profile` before the `up` subcommand.
- `pnpm pg:up full` passed on this machine with bff, web, visualizer-3d,
  postgres, and otel-collector healthy; it no longer fails with
  `unknown flag: --profile`.
- `pnpm pg:smoke` passed 10/10 checks, including the SSE
  `/visualization/events` smoke check.


## Failure Detail

### route-5 - Order Detail Route Returns 500

Command:

```bash
curl -s -o /dev/null -w '/orders/ord_demo %{http_code}\n' http://localhost:3000/orders/ord_demo
```

Expected:

- HTTP 200 and an order detail UI for `ord_demo`.

Actual:

- HTTP 500.
- Web container log:

  ```text
  Error: An unsupported type was passed to use(): [object Object]
  ```

Likely cause:

- `apps/web/app/orders/[orderId]/page.tsx` types `params` as a Promise and
  calls `use(params)`. The running app is Next.js 14.2, where route `params`
  are passed as a plain object for this page shape.

User impact:

- Checkout success redirects to `/orders/:orderId`, so a successful order
  leaves the user on a 500 page instead of confirmation.
- Users cannot open seeded or newly created order detail pages.
- Order status management UI is inaccessible.

Recommendation:

- Fix the web order detail page parameter handling for Next.js 14 before
  considering the commerce journey accepted.

### route-6 - Invalid Order ID Route Returns 500

Command:

```bash
curl -s -o /dev/null -w '/orders/does-not-exist %{http_code}\n' http://localhost:3000/orders/does-not-exist
```

Expected:

- HTTP 200 or 404 with a user-visible "Order not found" state.

Actual:

- HTTP 500 with the same `use(params)` error as route-5.

User impact:

- The resilience journey fails because invalid IDs show an app crash instead
  of a recoverable not-found state.

Recommendation:

- Fix the order detail route first; then rerun WEB-UAT-08 and WEB-UAT-09.

## Visualizer Findings and Recommendation

Observed from code and shell probes:

- `/visualizer` returns 200.
- The embed source is `/viz/index.html`.
- `/viz/index.html`, `/viz/scene.js`, and `/viz/config.js` are reachable
  through the web app.
- The standalone visualizer at `http://localhost:3002` returns 200.
- `/viz/config.js` configures the visualizer's data base URL as
  `http://localhost:3001`, matching the documented current-state note that the
  visualizer's own browser fetch still targets the host BFF.
- `scene.js` maps:
  - `cube` to box geometry.
  - `sphere` to sphere geometry.
  - `marker` to cone geometry.
  - `ok`, `warn`, `error`, `idle` to green, orange, red, and gray.
- `GET /visualization` currently contains real domain state: 7 catalog items,
  68 order items, and 1 cart marker.

Recommendation:

- No embed-only wire-up was changed. The proxy and assets are reachable, and
  the data feed is populated.
- A human should still execute WEB-UAT-13 and WEB-UAT-14 in a real browser to
  verify pixels, color coding, and reload behavior.
- If strict same-origin data fetch is required for the embedded scene, the
  minimal future wire-up is to give the embedded visualizer a proxy-relative
  API base such as `/api/bff` while preserving the standalone `:3002` path.

## Verdict

The app is partially valuable and navigable today: Catalog, cart backend CRUD,
checkout backend persistence, orders list, `/performance`, `/dev`, and
visualizer proxy/assets are present and reachable.

It is not yet acceptable as a complete user-facing commerce flow because the
order detail route returns 500. That breaks checkout confirmation, order detail
navigation, order status management, and invalid-order resilience.

Top blockers:

1. Fix `/orders/[orderId]` route parameter handling so detail pages render.
2. Rerun the checkout and orders journeys manually in a browser after that fix.
3. Visually verify the 3D scene and reload behavior in a real browser.
