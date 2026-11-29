# Orders paging design (UAT R6)

## Status

Approved in conversation on 2026-11-29, after an LLM council review: cursor
paging for the All orders list, a server cap on `/me/orders`, and the
existing server-driven Hot to Cold refetch kept. Finding: the
[2026-11-28 UAT run](../../uat/web-app-uat-run-2026-11-28.md), 08-4; tracker:
[uat-remediation.md](../../next-steps/uat-remediation.md), R6.

## Why

Load runs keep inserting orders (14,404 on 2026-11-29). The All orders tab
renders every one: switching to it blocked the page for 47 s and built
359,582 DOM nodes, and `GET /orders` returned 5.9 MB. Every list endpoint must
be bounded by the server.

## Approaches

| Approach | Trade-off |
| --- | --- |
| A. Cursor-page All orders; cap `/me/orders` (chosen) | Fixes the freeze; `/me/orders` (largest account: 43 orders) can adopt the cursor later because `nextCursor` is an added field |
| B. Cursor-page All orders and `/me/orders` | Consistent shapes now, for a list no account needs to page |
| Plain `limit=50`, no cursor | Least code, but no way past the newest rows, and not the shape a future orders service exposes |

A won: B's "change the shape once" argument fails because both responses gain
`nextCursor` without breaking existing readers.

## Design

### `GET /orders`

- Response: `{ items: Order[]; nextCursor: string | null }`, newest first by
  `placedAt` descending, then `orderId` descending. Load runs write many
  orders in the same millisecond (`placedAt` is `TIMESTAMP(3)`), so `orderId`
  breaks ties.
- Query: `limit` (integer 1 to 100, default 25) and `cursor` (opaque). The
  cursor is base64url of `<placedAt ISO>|<orderId>` for the oldest item of the
  previous page; the next page holds orders strictly older than it. A
  malformed cursor or an out-of-range `limit` returns 400.
- `nextCursor` is `null` on the last page.
- `?owner=session` returns the same shape with `nextCursor: null`, unpaged.
  Combining `owner` with `cursor` or `limit` returns 400.
- The BFF loads its order cache in `(placedAt, orderId)` order and keeps it in
  that order on insert, so a page is a binary search and a slice, with no copy
  or sort of the whole cache per call.

### `GET /me/orders`

Shape unchanged (`{ items, latest }`); the server returns at most the 100
newest orders. The "Paginate /me/orders" follow-up waits until an account
holds more than 100 orders.

### Web All orders tab

- Pages through `useSWRInfinite`; a "Load more" button fetches the next page
  while `nextCursor` is not null; rows are deduplicated by `orderId`.
- The Hot to Cold timer keeps refetching from the server, now across every
  loaded page. The refetch is deliberate: the server decides when the browser
  clock runs ahead, and the order-temperature tests depend on it.
  `useSWRInfinite` revalidates pages in order with fresh cursors, so loaded
  pages stay consistent.
- My account and This browser keep their single-request lists.

### Guards

- A BFF test with many orders sharing one `placedAt` proves page 1 holds the
  25 newest and page 2 neither repeats nor skips a row.
- A smoke check walks two pages with `limit=1` and rejects a malformed cursor.
- The e2e commerce mock pages the same way, and an e2e test covers Load more.

## Non-goals

Each gets a line in a new `docs/next-steps/orders-scaling.md` and a
`TODO(next-steps/orders-scaling)` anchor where the code lives:

- A lookup map for `GET /orders/:id` (a linear scan today).
- Loading every order at startup, and the cache's unbounded growth.
- Tagging or cleaning up load-test orders.
- A `(placedAt, orderId)` database index for an extracted orders service.
- Paging This browser; a k6 job that browses pages.
- The visualization feed's per-frame sort, which orders by `updatedAt`, not
  `placedAt`, so it cannot reuse the cache order.

## Left to the builder

- How `OrdersSection` shares the empty, error, and row rendering between the
  paged and unpaged lists.
