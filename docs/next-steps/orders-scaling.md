# Orders scaling

Status: open. Every orders list is now bounded by the server; the BFF's
in-memory order cache and the data that fills it are not.

Spec: [`docs/superpowers/specs/2026-11-29-orders-paging-design.md`](../superpowers/specs/2026-11-29-orders-paging-design.md)

Anchor: `git grep -n "TODO(next-steps/orders-scaling)"`.

## What shipped

- `GET /orders` returns one page, 25 by default and at most 100, newest first
  by `placedAt` then `orderId`, with an opaque `nextCursor`. With 14,404
  orders a page is about 10 KB and takes about 11 ms; the unpaged list was
  5.9 MB.
- The order cache stays in `(placedAt, orderId)` order, so a page is a binary
  search and a slice.
- `GET /me/orders` returns at most the 100 newest orders.
- The All orders tab pages with Load more.
- `GET /orders/:id` and the idempotent checkout replay look an order up in
  a map keyed by `orderId`, which holds the same objects as the cache.

## Open follow-ups

- **Load-test orders have no lifecycle.** Load runs write into the database
  the web app and the cache read, and nothing tags, isolates, or removes
  them. Every item below grows with each run. Options: tag synthetic orders
  so shopper views can leave them out, clean up after a run, or point load
  runs at a separate database.
- **The BFF loads every order at startup** and keeps them all in memory.
  Anchor in `OrdersService.onModuleInit`.
- **The visualization feed sorts every order on every frame**, by
  `updatedAt`, so it cannot reuse the cache order. Anchor in
  `VisualizationService.buildScene`.
- **No database index serves a global keyset query** on `(placedAt, orderId)`;
  an extracted orders service that reads Postgres directly needs one.
- **This browser is unpaged,** and `/me/orders` pages only once an account
  holds more than 100 orders ([login.md](login.md)).
- **No k6 job browses the paged list,** so nothing measures paging under load.
