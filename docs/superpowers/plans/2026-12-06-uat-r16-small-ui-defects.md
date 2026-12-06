# UAT R16 Small UI Defects Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A refused second Add explains the one-cup rule, the order lookup starts empty, and the empty-category copy and the cart button's name read correctly.

**Architecture:** One pure helper maps an add-to-cart failure to its message and whether to refetch the cart; the catalog card and quick view use it. The other three fixes are copy and state changes in their components, covered by the e2e specs and a browser rerun of the UAT steps.

**Tech Stack:** Next.js 14 App Router (client components), SWR, Vitest (node environment, `src/**/*.test.ts`), Playwright e2e (`tests/e2e`, not in CI), Chromium through the Playwright MCP server.

**Spec:** [`docs/superpowers/specs/2026-12-06-uat-r16-small-ui-defects-design.md`](../specs/2026-12-06-uat-r16-small-ui-defects-design.md)

## Global Constraints

- English; no credentials; no AI attribution in commits or docs.
- Load the `technical-writing` skill for doc edits: no em or en dashes, sentence-case headings, no delivery history in descriptive docs.
- The BFF and the Demo Mode fixture do not change (`mock-data.ts`, `getSampleOrderId` stay for R14).
- Exact copy: "Your cart already holds a cup. Place the order before adding another."; "Could not add to cart. Please try again."; "The catalog has no {noun} right now."; "Shopping cart with {countLabel(itemCount, "item")}".

## Review Focus

1. A 409 when the page shows an empty cart (the cup was added in another tab): after the refusal the header count reads 1. Browser check in Task 3.
2. A refusal in quick view: the dialog stays open and shows the cup message; it closes only after a successful add. Browser check in Task 3.
3. Demo Mode: the mock add never answers 409, so its adds and the `failAddToCart` e2e path keep the retry message. Unit test in Task 1 (500 and network error); the existing frontend-certification spec.
4. A whitespace-only order ID: `GET /orders/:id` stays disabled; an ID with spaces around it is sent trimmed. Browser check in Task 3.
5. The cart button's name at 0 and at 2 or more: "0 items" and "N items" as before; e2e regexes that match the name accept both "item" and "items". Task 2.

---

### Task 1: Add-to-cart refusal message

**Files:**
- Create: `apps/web/src/lib/api/add-to-cart-failure.ts`, `apps/web/src/lib/api/add-to-cart-failure.test.ts`
- Modify: `apps/web/src/components/catalog/ProductCard.tsx`, `apps/web/src/components/catalog/ProductQuickView.tsx`

**Interfaces:**
- Consumes: `ExpressoApiError` (`status`) from `@/lib/api/expresso-api`; `refreshCart()` from `useCart()`.
- Produces: `addToCartFailure(err: unknown): { message: string; refreshCart: boolean }`.

- [ ] **Step 1: Write the failing tests** in `add-to-cart-failure.test.ts`:
  - `"explains the one-cup rule and refreshes the cart on a 409"`: `new ExpressoApiError("POST", "/cart/items", 409, {...})` gives `{ message: "Your cart already holds a cup. Place the order before adding another.", refreshCart: true }`.
  - `"asks for a retry on a server error"`: status 500 gives `{ message: "Could not add to cart. Please try again.", refreshCart: false }`.
  - `"asks for a retry on a network error"`: `new TypeError("Failed to fetch")` gives the same retry result.
- [ ] **Step 2: Run** `pnpm --filter @mini-commerce/web exec vitest run src/lib/api/add-to-cart-failure.test.ts`. Expected: FAIL, the module does not exist.
- [ ] **Step 3: Implement** `addToCartFailure` (status 409 on an `ExpressoApiError`, else the retry result).
- [ ] **Step 4: Run** the same command. Expected: 3 passed.
- [ ] **Step 5: Wire** both add handlers: `catch (err)`, set the helper's message, and call `refreshCart()` when `refreshCart` is true. Quick view keeps its `console.error`.
- [ ] **Step 6: Run** `pnpm --filter @mini-commerce/web typecheck` and `pnpm --filter @mini-commerce/web lint`. Expected: no errors.
- [ ] **Step 7: Commit** `fix(web): explain the one-cup rule when Add is refused`.

### Task 2: Lookup, catalog copy, and cart button name

**Files:**
- Modify: `apps/web/src/components/sections/DevSection.tsx` (`OrderLookupCard`, `ActionButton`), `apps/web/src/components/catalog/ProductCatalogGrid.tsx`, `apps/web/src/components/system/AppShell.tsx`
- Modify: e2e specs that assert the cart button's name: `catalog-copy-and-controls`, `checkout-happy-path`, `purchase`, `session-isolation`, `visual-integrity`, `homepage-workspace`, `demo-scenarios`, `stage-narrow-layout`, `frontend-certification` (all under `tests/e2e/tests/`)

**Interfaces:**
- Consumes: `countLabel(count, singular, plural?)` from `@/lib/format/count-label`.
- Produces: `ActionButton` takes an optional `disabled?: boolean`.

- [ ] **Step 1: Update the e2e assertions**: exact "Shopping cart with 1 items" becomes "Shopping cart with 1 item"; regexes `\d+ items` become `\d+ items?`. Where a spec already checks the Food empty state, assert "The catalog has no food right now."
- [ ] **Step 2: Run** one mocked spec that asserts "1 item" (`pnpm --filter e2e exec playwright test <spec> --project <desktop project>`). Expected: FAIL on the old name.
- [ ] **Step 3: Implement**: the cart button's `aria-label` uses `countLabel(itemCount, "item")`; the empty description reads `The catalog has no ${filterNoun} right now.`; `OrderLookupCard` starts with `""`, a placeholder, sends `orderId.trim()`, and passes `disabled={orderId.trim() === ""}`; `ActionButton` disables on `loading || disabled`; drop the `getSampleOrderId` import.
- [ ] **Step 4: Run** the spec from Step 2. Expected: PASS.
- [ ] **Step 5: Run** `pnpm test`, `pnpm typecheck`, `pnpm lint`, `pnpm format`. Expected: all pass.
- [ ] **Step 6: Commit** `fix(web): start the order lookup empty and fix two plurals`.

### Task 3: Validate and record

**Files:**
- Modify: `docs/uat/web-app-uat.md` (WEB-UAT-03, 04, 05, 09 Expected), `docs/next-steps/uat-remediation.md` (R16 row, a validation section), `docs/next-steps/README.md` (item 1)

- [ ] **Step 1: Rebuild** the web image: `docker compose --profile web --profile viz -f infra/docker/compose.yaml up -d --build --wait bff web visualizer-3d`. Expected: healthy.
- [ ] **Step 2: Browser rerun** at `http://localhost:3000` of WEB-UAT-03, 04, 05, 09 plus Review Focus 1, 2, and 4. Expected: the new copy; the header count reads 1 after a refusal from an empty-looking cart; lookup starts empty and disabled.
- [ ] **Step 3: Update** the four UAT Expected blocks with the exact copy; set R16 to done with a link to a "Validation results (2026-12-06, R16 small UI defects)" section; README item 1 names R14 as the last remaining item.
- [ ] **Step 4: Commit** `docs(uat): record the R16 fix validation`.
