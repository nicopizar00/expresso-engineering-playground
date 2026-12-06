# UAT R14 Demo Mode Fixture Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Demo Mode shows the live shop: one product in EUR, a one-cup cart with the BFF's refusals, and the seeded `ord_demo`.

**Architecture:** The fixture (`mock-data.ts`) holds the data and the cart state; the mock client (`mockApi` in `expresso-api.ts`) applies the BFF's cart rules and throws `ExpressoApiError` with the BFF's statuses, as it already does for an empty checkout.

**Tech Stack:** TypeScript, Vitest (node environment, `src/**/*.test.ts`), Playwright e2e (`tests/e2e`, not in CI), Chromium through the Playwright MCP server.

**Spec:** [`docs/superpowers/specs/2026-12-06-uat-r14-demo-fixture-design.md`](../specs/2026-12-06-uat-r14-demo-fixture-design.md)

## Global Constraints

- English; no credentials; no AI attribution in commits or docs.
- Load the `technical-writing` skill for doc edits: no em or en dashes, sentence-case headings, no delivery history in descriptive docs.
- Live-mode code paths do not change; the e2e network fixtures do not change.
- Product: `prod_espresso`, `SKU-ESP-01`, "Cup of Coffee", "The one orderable product in this slice.", `drink`, `{ amountMinor: 180, currency: "EUR" }`.
- BFF messages, verbatim: "quantity must be exactly 1"; "cart already holds the one allowed cup; place the order or wait for it to clear"; "cannot change quantity to {n}; once selected, only Place Order is allowed"; "removal is not allowed once the cup is selected; place the order or wait for it to clear"; "Cart item {id} not found".
- Error body shape: `{ statusCode, error: { message } }`.

## Review Focus

1. Checkout in Demo Mode after the cup: Place Order still succeeds, clears the cart, and a new Add then succeeds. Vitest in Task 1.
2. Switching scenarios: Happy Path and Empty State empty the cart, Cart Filled sets exactly one line, so a refusal never survives a scenario switch. Vitest in Task 1 (Cart Filled, then Happy Path, then add).
3. Empty State: an add answers 404 (no product), not 409; the R16 helper shows the retry message. Vitest in Task 1.
4. The Orders list in Demo Mode: `ord_demo` shows Cold (placed 2026-05-14) and is not in "This browser". Browser check in Task 2.
5. Demo Mode Add on the catalog card: the first Add succeeds and the header reads "Shopping cart with 1 item". e2e in Task 2.

---

### Task 1: Fixture and mock cart rules

**Files:**
- Create: `apps/web/src/lib/api/mock-api.test.ts`
- Modify: `apps/web/src/lib/api/mock-data.ts`, `apps/web/src/lib/api/expresso-api.ts`, `apps/web/src/components/sections/DevSection.tsx` (two scenario descriptions)

**Interfaces:**
- Produces: `addMockCartItem(productId: string): Cart` (one line, quantity 1; the caller enforces the rules); `hasMockCartItem(itemId: string): boolean`; `updateMockCartItem`, `removeMockCartItem`, and `getSampleOrderId` are removed, and so is the `getSampleOrderId` re-export.

- [ ] **Step 1: Write the failing tests** in `mock-api.test.ts`, with `vi.stubEnv("NEXT_PUBLIC_DEMO_MODE", "true")` and `setMockScenario("happy")` before each test:
  - `"lists the seeded product"`: `getProducts()` gives exactly the Global Constraints product.
  - `"adds the cup, then refuses a second add with a 409"`: first add gives one line, `itemCount` 1, total 180 EUR; second add rejects with `ExpressoApiError` status 409 and the BFF message.
  - `"refuses a quantity other than 1 with a 400"`.
  - `"refuses an unknown product with a 404"` and, under `setMockScenario("empty")`, the seeded product too.
  - `"refuses a quantity change and a removal of the cup with a 409"`, and 404 for an unknown item ID.
  - `"fills the cart with the cup alone"`: `setMockScenario("cart-filled")` gives one line, quantity 1, 180 EUR; then `setMockScenario("happy")` and an add succeeds.
  - `"places the order and frees the cart"`: add, `checkout`, then add succeeds.
  - `"finds the seeded order"`: `getOrderById("ord_demo")` gives Demo Customer, total 560 EUR, two lines; `ord_sample_001` answers 404.
- [ ] **Step 2: Run** `pnpm --filter @mini-commerce/web exec vitest run src/lib/api/mock-api.test.ts`. Expected: FAIL (7 products, merged adds, no 409, `ord_sample_001`).
- [ ] **Step 3: Implement** the fixture and the rules per the spec; update the module header and the two Demo Guide descriptions.
- [ ] **Step 4: Run** the same command. Expected: all pass.
- [ ] **Step 5: Run** `pnpm test`, `pnpm typecheck`, `pnpm lint`, `pnpm format`. Expected: all pass.
- [ ] **Step 6: Commit** `fix(web): align the Demo Mode fixture with the one-cup shop`.

### Task 2: e2e, validation, and record

**Files:**
- Modify: `tests/e2e/tests/demo-scenarios.spec.ts`
- Modify: `docs/uat/web-app-uat.md` (intro note, WEB-UAT-10), `docs/next-steps/uat-remediation.md` (R14 row, validation section), `docs/next-steps/README.md` (UAT remediation moves to Done)

- [ ] **Step 1: Write the e2e tests**: Demo Mode Catalog shows "Cup of Coffee" and "1.80 EUR" with one Add; Add, then Add again shows "Your cart already holds a cup. Place the order before adding another." and the cart button stays "Shopping cart with 1 item" (exact); Cart Filled gives "Shopping cart with 1 item" (exact).
- [ ] **Step 2: Run** them on the Task 1 code: `pnpm --filter @mini-commerce/e2e exec playwright test tests/demo-scenarios.spec.ts --project chromium`. Expected: PASS. (Their RED evidence is Task 1's Vitest run; the e2e tests pin the wiring.)
- [ ] **Step 3: Rebuild** the web image and run WEB-UAT-10 in the browser, plus Review Focus 4.
- [ ] **Step 4: Update** the docs: the UAT intro says Demo Mode mirrors the seeded product, the one-cup cart, and `ord_demo`; WEB-UAT-10 expects Cup of Coffee at 1.80 EUR and a one-line Cart Filled cart; R14 done with a "Validation results (2026-12-06, R14 Demo Mode fixture)" section; README moves UAT remediation to Done.
- [ ] **Step 5: Commit** `docs(uat): record the R14 fix validation`.
