# UAT R15 Visualizer Stream Proxy Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The homepage scene keeps receiving orders after 30 s of quiet and after a BFF restart, because the web server ends its stream when the BFF stream ends.

**Architecture:** A Next.js route handler takes `/api/bff/visualization/events` out of the rewrite. It fetches the BFF stream and copies it through its own `ReadableStream` that closes, errors, and aborts with the BFF side. The logic sits in `src/lib/api/sse-proxy.ts` for Vitest; the route only supplies the URL.

**Tech Stack:** Next.js 14.2.35 App Router route handler, Web Streams, Vitest (node environment), Docker Compose, Chromium through the Playwright MCP server.

**Spec:** [`docs/superpowers/specs/2026-12-02-uat-r15-viz-stream-proxy-design.md`](../specs/2026-12-02-uat-r15-viz-stream-proxy-design.md)

## Global Constraints

- English; no credentials; no AI attribution in commits or docs.
- Load the `technical-writing` skill for doc edits: no em or en dashes, sentence-case headings, no delivery history in descriptive docs.
- The BFF SSE contract does not change (no heartbeat, no event IDs).
- Only `/api/bff/visualization/events` leaves the rewrite; `next.config.mjs` is unchanged.
- The BFF URL default matches `next.config.mjs`: `process.env.BFF_INTERNAL_URL || "http://localhost:3001"`, trailing slash removed.
- Source anchors for follow-ups use `TODO(next-steps/sse-liveness)`.

## Review Focus

1. Browser disconnect while the BFF is quiet: the BFF connection must close; a leak of subscribers is worse than R15. Live check in Task 3 (20 streams opened and killed, BFF connection count back to baseline); unit test in Task 1 (abort and cancel reach the BFF fetch).
2. BFF restart: the browser stream must end within seconds and the scene must draw the next order's cup. Live and browser checks in Task 3.
3. A stream quiet for more than 300 s (undici body timeout): it must end, not hang. Live check in Task 3, already measured in the spike.
4. A deploy with no BFF (Vercel demo): the route must answer 503 at once, not hang. Unit test in Task 1.
5. Buffering: frames must reach the browser one at a time (`no-transform`, no gzip). Header unit test in Task 1; live frame check in Task 3.

---

### Task 1: Stream proxy module and route

**Files:**
- Create: `apps/web/src/lib/api/sse-proxy.ts`, `apps/web/src/lib/api/sse-proxy.test.ts`
- Create: `apps/web/app/api/bff/visualization/events/route.ts` (replaces the uncommitted spike file)

**Interfaces:**
- Produces: `proxyEventStream(upstreamUrl: string, request: Request, fetchImpl?: typeof fetch): Promise<Response>`; route exports `runtime = "nodejs"`, `dynamic = "force-dynamic"`, `GET(request: Request): Promise<Response>`.

- [ ] **Step 1: Remove the spike.** `rm apps/web/app/api/bff/visualization/events/route.ts`; `git status --short` → Expected: no untracked route.
- [ ] **Step 2: Write the failing tests** in `sse-proxy.test.ts`, each with a fake `fetchImpl` returning a `Response` around a controllable `ReadableStream`:
  - `passes upstream bytes through unchanged` → body text equals `"data: {\"a\":1}\n\n"`.
  - `closes the browser stream when the upstream stream ends` → `reader.read()` resolves `{ done: true }` after the upstream closes.
  - `errors the browser stream when the upstream stream fails` → `reader.read()` rejects after the upstream errors.
  - `aborts the upstream fetch when the browser disconnects` → aborting the request's `AbortController` sets the `signal` passed to `fetchImpl` to aborted.
  - `aborts the upstream fetch when the browser stream is cancelled` → `body.cancel()` aborts that signal.
  - `answers 503 when the upstream is unreachable` → `fetchImpl` rejects; status 503.
  - `answers 502 when the upstream answers an error status` → upstream 500; status 502.
  - `sends event-stream headers that forbid caching and transforms` → `content-type` `text/event-stream`, `cache-control` `no-cache, no-transform`.
  - `requests the upstream as an uncached event stream` → `fetchImpl` init has `cache: "no-store"` and `accept: text/event-stream`.
- [ ] **Step 3: Run** `pnpm --filter @mini-commerce/web exec vitest run src/lib/api/sse-proxy.test.ts` → Expected: FAIL, module `./sse-proxy` not found.
- [ ] **Step 4: Implement** `proxyEventStream` in `sse-proxy.ts`: one `AbortController` for the upstream, aborted by `request.signal` and by the body's `cancel()`; a `pull`-based `ReadableStream` that enqueues upstream chunks, closes on `done`, errors on a read failure. Then `route.ts`: the BFF URL per Global Constraints, `GET` calls `proxyEventStream(\`${url}/visualization/events\`, request)`, and a `TODO(next-steps/sse-liveness)` comment saying the route exists because the rewrite proxy leaves the browser response open.
- [ ] **Step 5: Run** the Step 3 command → Expected: 9 passed. Then `pnpm --filter @mini-commerce/web typecheck` and `pnpm --filter @mini-commerce/web lint` → Expected: exit 0.
- [ ] **Step 6: Commit** `fix(web): end the scene stream when the BFF stream ends`.

### Task 2: Docs and follow-ups

**Files:**
- Modify: `docs/architecture/web-entry-point.md` (the diagram and "API base selection and rewrites": the scene stream path is a route handler and why), `apps/visualizer-3d/public/transport.js` (one `TODO(next-steps/sse-liveness)` comment at the SSE `error` handler: no frame-age watchdog), `docs/uat/web-app-uat.md` (WEB-UAT-14: wait 35 s after Add, then Place Order; Expected says so), `docs/next-steps/README.md` (index entry).
- Create: `docs/next-steps/sse-liveness.md` (the spec's five non-goals, each with trigger and files).

- [ ] **Step 1: Check (fails now).** `git grep -c "TODO(next-steps/sse-liveness)"` → Expected: 1 file (the route); `ls docs/next-steps/sse-liveness.md` → Expected: no such file.
- [ ] **Step 2: Edit and create** the files above.
- [ ] **Step 3: Verify.** `git grep -l "TODO(next-steps/sse-liveness)"` → Expected: the route and `transport.js`; every relative link in the changed docs resolves (`ls` each target); `grep -nP "\x{2014}|\x{2013}| -- "` on the changed docs → Expected: no matches.
- [ ] **Step 4: Commit** `docs: route the scene stream and track SSE liveness follow-ups`.

### Task 3: Verify on the running stack and record

**Files:**
- Modify: `docs/next-steps/uat-remediation.md` (R15 row: cause, status done with a link to the validation section; validation results section at the end), `docs/next-steps/README.md` (item 1), the spec's 6-minute spike row if still open.

- [ ] **Step 1: Stack.** `ORDER_COOL_DOWN_SECONDS=30 docker compose --profile web --profile viz -f infra/docker/compose.yaml up -d --build --wait bff web visualizer-3d`; `./dev smoke` → Expected: healthy, 24 of 24; build output lists `ƒ /api/bff/visualization/events`.
- [ ] **Step 2: Live checks through `:3000`.** 45 s quiet then a cart add → frame arrives; BFF restart → stream ends within 10 s; 20 streams opened and killed → BFF connections on 3001 back to baseline within 10 s; `GET /api/bff/visualization` and `/api/bff/products` → 200.
- [ ] **Step 3: Browser.** At 1440 x 900: Add, wait 60 s, Place Order as Guest → the embedded canvas shows a falling cup (changed pixels moving down). Restart the BFF, wait for the stage to show live again, Add and Place Order → a falling cup again, without Reload.
- [ ] **Step 4: Record** the results in `uat-remediation.md` (R15 done; validation section with every number), README item 1 names what remains (R16, R14).
- [ ] **Step 5: Verify** links and dashes as Task 2 Step 3; `pnpm test` → Expected: exit 0.
- [ ] **Step 6: Commit** `docs(uat): record the R15 fix validation`.
