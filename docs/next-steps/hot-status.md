# Hot Coffee Banner

Status: open (core shipped 2026-10-05; follow-ups below).

Spec: [`docs/superpowers/specs/2026-10-05-hot-status-banner-design.md`](../superpowers/specs/2026-10-05-hot-status-banner-design.md)

## What shipped

- **BFF:** `GET /me/hot-status` → `{hotCount, nextCoolsAt, serverTime}`
  for the signed-in user (`auth` cookie only; 401 otherwise). One Postgres
  aggregate in `HotStatusService`; never loads order rows. Composite indexes
  `(ownerUsername, placedAt)` and `(ownerEmail, placedAt)`.
- **Web:** `HotCoffeeBanner` above the home stage while `hotCount ≥ 1`:
  "☕ 2 hot coffees — next one cools in 3:12". SWR polls every 15 s (paused in
  hidden tabs), refetches 500 ms after `nextCoolsAt`, and after checkout and
  sign-in.
- **Perf:** the `http-purchase-registered` → `http-auth-login` →
  `http-me-hot-status` Punch workflow, with Punch optional datasets for the
  login fallback. See the "http-purchase-registered → http-auth-login →
  http-me-hot-status" section of
  [`tests/performance/k6/README.md`](../../tests/performance/k6/README.md).
  The Kubernetes runtime cannot run it yet: it has no optional dataset slot
  ([punch-k8s.md](punch-k8s.md), follow-up 8).
- **Smoke:** checks hot-status after an order for self.

## Why polling, not streaming

The Punch k6 image (k6 0.54, no extensions) cannot hold an SSE stream, so a
pushed banner could not be load-tested. Polling keeps the banner's real
traffic identical to what Punch drives.

## Contract for Punch

- Only `Cookie: auth=<token>` is needed.
- Tokens stay valid across jobs (`AUTH_SESSION_TTL_DAYS`, default 30).
- Each login creates its own session; a user can hold many.

## Open follow-ups

- **SSE push** (`GET /me/hot-status/stream`) with owner-carrying domain
  events, once Punch can drive SSE (`xk6-sse`).
- An order placed for me from another browser shows up within one poll
  interval (≤ 15 s), not instantly.
