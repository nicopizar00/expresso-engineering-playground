# UAT R9 Stage Narrow Layout Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make the homepage usable from 320 px to desktop: the catalog and Add always fit, the scene stays on screen at Add, and the page never scrolls.

**Architecture:** Two viewport rules in `globals.css` (strip below 1200 px, stage below 768 px) plus a small reveal helper that scrolls the checkout panel into view after "Proceed to Checkout". Playwright checks layout per viewport; Vitest covers the helper.

**Tech Stack:** Next.js 14, hand-written CSS, Vitest (node, lib only), Playwright.

**Spec:** [`docs/superpowers/specs/2026-11-29-uat-r9-stage-narrow-layout-design.md`](../specs/2026-11-29-uat-r9-stage-narrow-layout-design.md)

## Global Constraints

- Breakpoints: strip rule `@media (max-width: 1199.98px)`; stage rule `@media (max-width: 767.98px)`.
- Band: `order: -1; flex: 0 0 35%; min-height: 180px`.
- Shell: `height: 100vh; height: 100dvh`.
- Desktop at 1280 x 720 and 1440 x 900 keeps today's geometry: catalog 424 px and 584 px, cart beside it.
- No AI attribution in commits.

## Review Focus

1. Other sections (Orders, Performance, API) under the stage rule: one-column strip, no horizontal overflow. Test in Task 3.
2. "Proceed to Checkout" at desktop widths must not move anything (`block: "nearest"` is a no-op when visible). Existing desktop checkout specs, Task 2 run.
3. Landscape phone (844 x 390): rail, not band; Add reachable by scrolling the strip. Test in Task 1.
4. Exactly 1199 vs 1200 px: one column vs two, no overlap at either. Covered by the 1024 and 1280 cases in Task 1, checked live at 1199 and 1200 in Task 3.
5. The panel is not rendered yet when the drawer button fires (section switch from Orders): the helper retries per frame and gives up after 30. Unit test in Task 2.

---

### Task 1: Narrow layout rules

**Files:** Modify `apps/web/app/globals.css` (home-stage block and its header comment, `.home-shell-root`). Test: create `tests/e2e/tests/stage-narrow-layout.spec.ts`.

- [ ] **Step 1: Failing e2e.** Mocks: `installCommerceApiMock(page, { products })` with one drink product, plus a route for `/viz/index.html` returning a static page with a canvas. For each case `{ width, height, mobile, scene: "band" | "rail", strip: "stacked" | "side", addInView }`:
  - 390 x 844 mobile, band, stacked, true
  - 844 x 390 mobile, rail, stacked, false
  - 768 x 1024, rail, stacked, true
  - 1024 x 768, rail, stacked, true
  - 1280 x 720, rail, side, true
  - 1440 x 900, rail, side, true

  Assert: `scrollHeight <= innerHeight + 1`; `expectNoHorizontalOverflow`; `home-catalog` width >= 280; band means scene bottom <= catalog top, rail means scene left >= catalog right; stacked means cart top >= catalog bottom, side means cart left >= catalog right; the cart aside's right edge <= viewport width; when `addInView`, Add `toBeInViewport({ ratio: 1 })` before any scroll. Then click Add (`locator.click()`), expect the header cart count 1, and `expectInViewport` on the scene iframe.
- [ ] **Step 2: Run** `pnpm --filter @mini-commerce/e2e exec playwright test tests/stage-narrow-layout.spec.ts`. Expected: FAIL at 390, 844, 768, 1024 (catalog under 280 px); 1280 and 1440 PASS.
- [ ] **Step 3: Implement** the shell `dvh`, the strip rule (`.home-stage-strip:not(.home-stage-strip--full)`: one column, `grid-auto-rows: max-content`, `overflow-y: auto`; catalog and cart `overflow: visible`), and the stage rule (stage `flex-direction: column`; band per Global Constraints; strip `flex: 1 1 0; min-width: 0; min-height: 0`). Rewrite the block comment that says the stage is desktop only.
- [ ] **Step 4: Run** the spec, then `tests/homepage-workspace.spec.ts tests/visual-integrity.spec.ts`. Expected: PASS.
- [ ] **Step 5: Commit** `fix(web): fit the homepage stage to phone and tablet widths`.

### Task 2: Proceed to Checkout reveals the panel

**Files:** Create `apps/web/src/lib/dom/reveal-when-ready.ts` and its `.test.ts`. Modify `apps/web/src/components/cart/CartDrawer.tsx`, `apps/web/app/page.tsx` (cart aside). Test: add a case to `tests/e2e/tests/stage-narrow-layout.spec.ts`.

**Interfaces:** `revealWhenReady<T>(find: () => T | null, reveal: (target: T) => void, nextFrame: (cb: () => void) => void, maxFrames = 30): void`.

- [ ] **Step 1: Failing unit tests:** found at once, `reveal` runs once and `nextFrame` never; found on the third frame, `reveal` runs once after three frames; never found, `nextFrame` runs exactly `maxFrames` times and `reveal` never.
- [ ] **Step 2: Failing e2e** at 390 x 844 mobile: add the product, open Orders from the mobile menu, open the cart drawer, click "Proceed to Checkout". Expect the drawer hidden, `#checkout` focused, and the "Place Order" button `toBeInViewport()`.
- [ ] **Step 3: Run** `pnpm --filter @mini-commerce/web exec vitest run src/lib/dom/reveal-when-ready.test.ts` and the e2e. Expected: FAIL (module missing; Place Order out of view).
- [ ] **Step 4: Implement** the helper; the aside gets `id="checkout"` and `tabIndex={-1}`; the drawer button, after `setSection("catalog")` and `onClose()`, calls `revealWhenReady(() => document.getElementById("checkout"), (el) => { el.scrollIntoView({ block: "nearest" }); el.focus({ preventScroll: true }); }, requestAnimationFrame)`.
- [ ] **Step 5: Run** both, plus `tests/purchase.spec.ts tests/checkout-happy-path.spec.ts` and `pnpm --filter @mini-commerce/web typecheck`. Expected: PASS.
- [ ] **Step 6: Commit** `fix(web): bring the checkout panel into view from the cart drawer`.

### Task 3: Phone tests back on, section guard, docs

**Files:** Modify `tests/e2e/tests/purchase.spec.ts` (drop `.skip` and its comment), `tests/e2e/tests/checkout-happy-path.spec.ts` (restore the `Mobile Chrome` profile: 390 x 844, `isMobile`, `hasTouch`), `tests/e2e/tests/stage-narrow-layout.spec.ts` (section guard), `docs/superpowers/specs/2026-09-10-homepage-visualizer-stage-design.md` (supersession note under the mobile non-goal), `docs/next-steps/uat-remediation.md` (R9 done, validation results), `docs/next-steps/README.md` (item 1). Create `docs/next-steps/stage-narrow-layout.md` (the spec's non-goals as follow-ups).

- [ ] **Step 1: Section guard e2e** at 390 x 844 mobile: for Orders, Performance, API (via the mobile menu), the section's `scrollWidth <= clientWidth + 1` and `expectNoHorizontalOverflow`. Passes on arrival (regression guard for the stage rule).
- [ ] **Step 2: Re-enable** the two phone tests. Run `pnpm --filter @mini-commerce/e2e exec playwright test tests/purchase.spec.ts tests/checkout-happy-path.spec.ts tests/stage-narrow-layout.spec.ts`. Expected: PASS.
- [ ] **Step 3: Real stack.** Rebuild web (`docker compose --profile web --profile viz -f infra/docker/compose.yaml up -d --build --wait bff web visualizer-3d`). At 390 x 844: add the product, sample the band's canvas in-page (non-uniform pixels after the cup spawns), and record catalog width and Add position. Check 1199 and 1200 px for no overlap.
- [ ] **Step 4: Docs** per Files; then the full gate: `pnpm test && pnpm typecheck && pnpm lint && pnpm format` and the full e2e suite (expected: only the 9 known failures).
- [ ] **Step 5: Commit** `test(e2e): run the phone checkout specs again and record UAT R9`.
