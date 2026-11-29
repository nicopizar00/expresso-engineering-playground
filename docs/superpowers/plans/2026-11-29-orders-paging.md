# Orders Paging Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Bound every orders list on the server: cursor-page `GET /orders` and the All orders tab, cap `GET /me/orders` at 100.

**Architecture:** The BFF keeps its order cache sorted by `(placedAt, orderId)` so a page is a binary search and a slice; an opaque cursor encodes the oldest key of the previous page. The web All orders tab pages through `useSWRInfinite` with a Load more button. Out-of-scope scaling work gets a next-steps record and code anchors.

**Tech Stack:** NestJS + Prisma + Vitest (BFF), Next.js 14 + SWR 2 (web), Playwright (e2e), Python standard library (smoke).

**Spec:** [`docs/superpowers/specs/2026-11-29-orders-paging-design.md`](../specs/2026-11-29-orders-paging-design.md)

## Global Constraints

- `GET /orders` response: `{ items: Order[]; nextCursor: string | null }`, newest first by `placedAt` desc, then `orderId` desc.
- `limit`: integer 1 to 100, default 25. Cursor: base64url of `<placedAt ISO>|<orderId>`; malformed cursor or out-of-range limit is 400.
- `?owner=session`: same shape, `nextCursor: null`, unpaged; `owner` with `cursor` or `limit` is 400.
- `GET /me/orders`: shape unchanged, at most the 100 newest.
- The Hot to Cold timer keeps refetching from the server.
- No AI attribution in commits; English in committed content.

## Review Focus

1. Orders inserted while someone pages (load runs): page 2 from an old cursor neither repeats nor skips older rows. Test in Task 1.
2. A well-formed cursor whose order is not in the cache (tampered, or issued before a restart): the page holds the orders strictly older than its key. Test in Task 1.
3. Load more and a cool-down revalidation overlapping: no order appears twice. Test in Task 4.
4. Repeated query parameters (`?limit=1&limit=2`, two cursors): 400, not a crash. Test in Task 1.
5. Demo Mode, whose mock lists are unpaged: All orders renders and shows no Load more. Checked in Task 5's browser pass.

---

### Task 1: Paged `GET /orders` in the BFF

**Files:**
- Create: `apps/bff/src/modules/orders/order-cursor.ts`
- Test: `apps/bff/src/modules/orders/order-cursor.spec.ts`
- Modify: `apps/bff/src/modules/orders/orders.service.ts` (`onModuleInit`, `listAll`, cache inserts in `create`)
- Modify: `apps/bff/src/modules/orders/orders.controller.ts` (`list`)
- Modify: `apps/bff/src/modules/orders/orders.types.ts`, `packages/contracts/src/index.ts` (`OrdersResponse`)
- Test: `apps/bff/src/modules/orders/orders.service.spec.ts`, `apps/bff/src/modules/orders/orders.controller.spec.ts`
- Modify: `docs/reference/http-api.md` (`GET /orders` section)

**Interfaces:**
- Produces, in `order-cursor.ts`: `interface OrderKey { readonly placedAt: string; readonly orderId: string }`; `encodeOrderCursor(key: OrderKey): string`; `decodeOrderCursor(cursor: string): OrderKey | null` (null when malformed); `compareOrderKeys(a: OrderKey, b: OrderKey): number` (ascending: `placedAt` as epoch ms, then `orderId` by string order).
- Produces, on `OrdersService`: `listPage(options: { cursor?: OrderKey; limit: number }): { items: ReadonlyArray<Order>; next: OrderKey | null }`. `listAll()` keeps its signature and newest-first output.
- Produces: `OrdersResponse = { readonly items: ReadonlyArray<Order>; readonly nextCursor: string | null }` in both type files.
- Produces, on `OrdersController`: `list(owner, cursor, limit, req, res)` with `@Query("cursor")` and `@Query("limit")` typed `string | string[] | undefined`.

- [ ] **Step 1: Write the cursor tests**

`order-cursor.spec.ts`: a key survives `decodeOrderCursor(encodeOrderCursor(key))`; `decodeOrderCursor` returns `null` for `""`, `"%%%"`, base64url of `"no-separator"`, base64url of `"not-a-date|ord_1"`, and base64url of `"2026-11-29T00:00:00.000Z|"`; `compareOrderKeys` orders by `placedAt`, then by `orderId` when `placedAt` is equal.

- [ ] **Step 2: Write the paging tests in `orders.service.spec.ts`**

```ts
// Fixture: 30 DB rows with one shared placedAt, orderIds ord_101..ord_130.
it("pages newest first with orderId breaking placedAt ties", async () => {
  const p1 = service.listPage({ limit: 25 });
  expect(p1.items.map((o) => o.orderId)).toEqual(idsDescending.slice(0, 25));
  const p2 = service.listPage({ cursor: p1.next!, limit: 25 });
  expect(p2.items.map((o) => o.orderId)).toEqual(idsDescending.slice(25));
  expect(p2.next).toBeNull();
});
it("keeps page 2 stable when newer orders arrive after page 1", ...);   // create() 3 orders between the calls; p2 unchanged
it("returns orders strictly older than a cursor that is not in the cache", ...);
it("keeps listAll newest first after create()", ...);
```

Update the `onModuleInit` test: `findMany` is called with `orderBy: [{ placedAt: "asc" }, { orderId: "asc" }]`.

- [ ] **Step 3: Write the controller tests in `orders.controller.spec.ts`**

No owner: `listPage` gets `{ limit: 25 }` and the result is `{ items, nextCursor: encodeOrderCursor(next) }` or `nextCursor: null`. `limit: "10"` passes 10. 400 for `limit` `"0"`, `"101"`, `"abc"`, `["1", "2"]`; for a malformed cursor; for two cursors; for `owner: "session"` with a cursor or a limit. `owner: "session"` returns `{ items, nextCursor: null }`. Existing `toEqual({ items: [] })` expectations gain `nextCursor: null`.

- [ ] **Step 4: Run them to verify they fail**

Run: `pnpm --filter @mini-commerce/bff exec vitest run src/modules/orders`
Expected: FAIL (`order-cursor` module missing, `listPage` undefined).

- [ ] **Step 5: Implement**

`order-cursor.ts` per the Interfaces block (`Buffer` base64url). In the service: load with the two-key `orderBy`; replace both `this.cache.push(...)` calls with an insert at the binary-search position for `compareOrderKeys`; `listAll()` returns the cache reversed with temperature, no sort; `listPage` finds the lower bound of the cursor key (or the cache length without one), takes up to `limit` items before it, newest first, and returns `next` as the key of the oldest returned item when older items remain. Controller constants `ORDERS_PAGE_DEFAULT = 25`, `ORDERS_PAGE_MAX = 100`.

- [ ] **Step 6: Run the tests, typecheck, and update the docs**

Run: `pnpm --filter @mini-commerce/bff exec vitest run src/modules/orders && pnpm --filter @mini-commerce/bff typecheck && pnpm --filter @mini-commerce/contracts typecheck`
Expected: PASS. Then document `limit`, `cursor`, `nextCursor`, the ordering, and the 400 cases in `http-api.md`.

- [ ] **Step 7: Commit**

```bash
git add apps/bff/src/modules/orders packages/contracts/src/index.ts docs/reference/http-api.md docs/superpowers/specs/2026-11-29-orders-paging-design.md docs/superpowers/plans/2026-11-29-orders-paging.md
git commit -m "feat(bff): page GET /orders with an opaque (placedAt, orderId) cursor"
```

### Task 2: Cap `GET /me/orders` at 100

**Files:**
- Modify: `apps/bff/src/modules/orders/orders.service.ts` (`listForAccount`)
- Test: `apps/bff/src/modules/orders/orders.service.spec.ts`
- Modify: `docs/reference/http-api.md` (`GET /me/orders`), `docs/next-steps/login.md` (the paginate follow-up)

- [ ] **Step 1: Write the failing test**: `listForAccount` calls `findMany` with `take: 100` and `orderBy: [{ placedAt: "desc" }, { orderId: "desc" }]`.
- [ ] **Step 2: Run it**: `pnpm --filter @mini-commerce/bff exec vitest run src/modules/orders/orders.service.spec.ts`. Expected: FAIL on the call arguments.
- [ ] **Step 3: Add `take` (constant `ACCOUNT_ORDERS_MAX = 100`) and the two-key `orderBy`.**
- [ ] **Step 4: Run it**: same command. Expected: PASS.
- [ ] **Step 5: Docs**: `http-api.md` says `/me/orders` returns at most the 100 newest; `login.md` replaces "Paginate `/me/orders` (currently unbounded)" with "Page `/me/orders` once an account holds more than 100 orders; the server returns the 100 newest."
- [ ] **Step 6: Commit**: `fix(bff): cap GET /me/orders at the 100 newest orders`.

### Task 3: Smoke walks two pages

**Files:**
- Modify: `scripts/pg/smoke.py` (new check after `GET  /orders?owner=bogus (rejected)`)
- Modify: smoke counts in `CLAUDE.md:37`, `README.md:25,31`, `docs/architecture/orchestrator-python.md:93`, `docs/local-development.md:94`, `docs/quality-strategy/README.md:83` (23 → 24)

**Interfaces:**
- Consumes: Task 1's `GET /orders?limit=&cursor=`.

- [ ] **Step 1: Add the check `GET  /orders?limit=1 (two pages)`**: page 1 has exactly one item and a string `nextCursor`; page 2 (`limit=1&cursor=<nextCursor>`) has one item with a different `orderId` whose `placedAt` is not newer than page 1's; `GET /orders` (no params) has at most 25 items; `GET /orders?cursor=not-a-cursor` returns 400.
- [ ] **Step 2: Run against the pre-Task-1 BFF image**: `./dev smoke`. Expected: the new check fails (`nextCursor` missing). Then rebuild: `docker compose --profile web --profile viz -f infra/docker/compose.yaml up -d --build --wait bff` and rerun. Expected: `All 24 smoke checks passed.`
- [ ] **Step 3: Gates**: `uvx ruff@0.7.4 check scripts/pg && uvx ruff@0.7.4 format --check scripts/pg`. Expected: clean.
- [ ] **Step 4: Update the six smoke counts and commit**: `test(smoke): walk two pages of GET /orders`.

### Task 4: Web All orders pages with Load more

**Files:**
- Modify: `apps/web/src/lib/api/expresso-api.ts` (`getOrders` in the real, mock, and switching clients)
- Test: `apps/web/src/lib/api/expresso-api.test.ts`
- Modify: `apps/web/src/lib/api/mock-data.ts` (`getAllMockOrders`, `getMyMockOrders` add `nextCursor: null`)
- Modify: `apps/web/src/components/sections/OrdersSection.tsx` (All orders list)
- Modify: `tests/e2e/fixtures/commerce-api.ts` (`GET /orders` paging)
- Test: create `tests/e2e/tests/orders-paging.spec.ts`

**Interfaces:**
- Consumes: Task 1's `OrdersResponse`.
- Produces: `getOrders(cursor?: string): Promise<OrdersResponse>`; the real client requests `/orders` or `/orders?cursor=<encodeURIComponent(cursor)>`.

- [ ] **Step 1: Write the failing tests**: in `expresso-api.test.ts`, `getOrders("a/b+c=")` requests `GET /orders?cursor=a%2Fb%2Bc%3D`. In `orders-paging.spec.ts` (mock seeded with 30 orders via `seedOrders`): All orders shows 25 rows and a "Load more" button; clicking it shows 30 rows and removes the button; the 30 rendered order ids are unique.
- [ ] **Step 2: Run them**: `pnpm --filter @mini-commerce/web exec vitest run src/lib/api/expresso-api.test.ts` and `pnpm --filter @mini-commerce/e2e exec playwright test tests/orders-paging.spec.ts`. Expected: both FAIL.
- [ ] **Step 3: Implement**: the client signature above; mock lists return `nextCursor: null`; the e2e fixture pages `GET /orders` without `owner` like the BFF (25 default, `limit`, opaque cursor of its choosing, `nextCursor`); `OrdersSection` renders All orders from `useSWRInfinite` keyed `["orders", cursor]`, flattens pages, dedupes by `orderId`, shows a "Load more" button while the last page's `nextCursor` is not null, and passes the infinite `mutate` to `useRevalidateAtCoolDown` so every loaded page revalidates. My account and This browser keep `useSWR`.
- [ ] **Step 4: Run them**: the two commands from Step 2, then `pnpm --filter @mini-commerce/web typecheck && pnpm --filter @mini-commerce/web test && pnpm --filter @mini-commerce/e2e exec playwright test tests/visual-integrity.spec.ts tests/account-orders.spec.ts`. Expected: PASS.
- [ ] **Step 5: Commit**: `feat(web): page the All orders list with Load more`.

### Task 5: Scaling follow-ups, R6 status, browser pass

**Files:**
- Create: `docs/next-steps/orders-scaling.md`
- Modify: `docs/next-steps/README.md` (open threads), `docs/next-steps/uat-remediation.md` (R6 status and a validation entry)
- Modify: anchors `TODO(next-steps/orders-scaling)` at `OrdersService.get` (linear scan), `OrdersService.onModuleInit` (full load and growth), and the sort in `VisualizationService.buildScene`

- [ ] **Step 1: Write `orders-scaling.md`** listing the spec's non-goals, each with where it lives; add it to the README's open threads.
- [ ] **Step 2: Add the three anchors**; verify `git grep -n "TODO(next-steps/orders-scaling)"` prints three lines.
- [ ] **Step 3: Browser pass**: rebuild `bff` and `web`; in Chromium at 1440 x 900 the All orders tab renders 25 rows in under 1 s, Load more appends 25, and `GET /api/bff/orders` is under 20 KB; with Demo Mode on, All orders renders without Load more.
- [ ] **Step 4: Full gates**: `pnpm test && pnpm typecheck && pnpm lint && pnpm format`, the pg suite, `./dev smoke`. Expected: all green, 24 smoke checks.
- [ ] **Step 5: Record and commit**: R6 status done with the measured numbers; commit `docs(next-steps): record orders scaling follow-ups and close UAT R6`.
