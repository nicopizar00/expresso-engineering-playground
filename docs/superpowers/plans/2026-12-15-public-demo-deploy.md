# Public demo deployment implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A public URL serves the storefront, live orders, and the 3D visualizer at no cost: the web app and scene files on Vercel Hobby, one BFF container on Render Free, and PostgreSQL 18 on Neon Free.

**Architecture:** The browser talks to Vercel, which serves the Next.js app and the static visualizer and proxies `/api/bff/*` to Render. The scene's event stream is the one exception: Vercel answers it with a 307 redirect to the BFF's public URL, so no Vercel function holds a stream open. Schema changes and BFF deploys run from one manual GitHub workflow, in that order.

**Tech Stack:** Next.js 14.2, NestJS 10, Prisma 6.19, PostgreSQL 18 on the demo and 16 locally, Node 24, Docker, GitHub Actions, Vercel, Render Blueprints, Neon.

**Spec:** none. The decisions and their evidence are in this document.

## Decisions

| Decision                                                               | Reason                                                                                                                                                                                                   |
| ---------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Vercel Root Directory is `apps/web`; the root `vercel.json` is deleted | The root configuration needs `next` in the root `package.json`, and that dependency is gone. Builds can read `../visualizer-3d` by default ([Vercel](https://vercel.com/docs/builds/configure-a-build)). |
| The visualizer ships as static files under `/viz`                      | Next.js checks `public/` before the rewrites ([Next.js 14](https://nextjs.org/docs/14/app/api-reference/next-config-js/rewrites)), so the local nginx proxy keeps working unchanged.                     |
| The stream redirects to the BFF                                        | Vercel caps Hobby functions at 300 seconds. `EventSource` follows the redirect, and the scene still falls back to polling.                                                                               |
| Exactly one BFF instance                                               | Carts, the order cache, and the order ID counter live in process memory.                                                                                                                                 |
| Node 24                                                                | Node 20 is end-of-life. Vercel offers 22, 24, and 26; the Dockerfiles depend on Corepack, which Node 25 and later no longer bundle.                                                                      |
| Migrations run in GitHub Actions                                       | Render's pre-deploy command, one-off jobs, and shell are paid features ([Render](https://render.com/docs/free)).                                                                                         |
| The demo database runs PostgreSQL 18                                   | The migrations, seed, and order flow give the same results on 18.7 and 16.14. Local development and CI stay on 16 until [postgres-18.md](../../next-steps/postgres-18.md) is done.                       |
| Grafana tabs are hidden                                                | The demo has no Grafana service.                                                                                                                                                                         |

**Out of scope:** Grafana Cloud, rate limiting (tracked in [login.md](../../next-steps/login.md)), a keep-awake ping, a custom domain, and the Next.js upgrade. Next.js 14 is outside its [support policy](https://nextjs.org/support-policy) and needs its own plan. Without rate limiting, someone can make the demo slow or unavailable; with no payment card on any account, they cannot create a bill.

## Evidence

Measured locally on 2026-12-15 (Apple Silicon, production images). Nothing has been tested on Render, Neon, or Vercel yet.

| Claim                                         | Result                                                                                          |
| --------------------------------------------- | ----------------------------------------------------------------------------------------------- |
| The BFF fits in Render's 512 MB               | Highest process peak 211 MB (50 users, 50 stream viewers, telemetry on), no out-of-memory kills |
| It is usable at 0.1 CPU                       | 5 users: median 0.6 s, slowest 8.2 s, 0 of 950 requests failed                                  |
| BFF boot at 0.1 CPU                           | 35 s with seed data, 58 s with about 10,700 orders                                              |
| Node 24 works                                 | Both images build; BFF tests 271 of 271                                                         |
| Static `/viz` plus the stream redirect works  | In a production Next.js build, the scene reported `live (sse)` from the BFF's own origin        |
| Dropped database connections break a checkout | The first order after the drop returned 500                                                     |
| `max_idle_connection_lifetime` fixes that     | 4 of 4 orders after idle drops returned 201                                                     |
| Two BFFs on one database collide              | `Unique constraint failed on the fields: (orderId)`, returned as 500                            |
| The current Vercel URL                        | 404 `DEPLOYMENT_NOT_FOUND`; last recorded deployment 2026-05-30                                 |

## Global Constraints

- No AI attribution in commits, PR text, or docs. Committed text is in English.
- Docs: load `technical-writing`; no em dashes, en dashes, or `--`; sentence-case headings.
- No secret, connection string, or deploy hook URL in the repository, logs, or PR text.
- Add no payment card to Vercel, Render, or Neon.
- `./dev up full` and `./dev smoke` behave as before: every new setting is off when unset.
- Neon connection parameters are exactly `sslmode=require&connect_timeout=15&max_idle_connection_lifetime=240`. The last value must stay below Neon's 300-second suspend delay.
- New settings: `TRUST_PROXY_HOPS`, `SEED_DEMO_USERS` (BFF); `BFF_PUBLIC_URL`, `NEXT_PUBLIC_HIDE_GRAFANA` (web).
- Work on branch `feat/public-demo`. Push, merge, and create cloud resources only when the owner says so.
- Steps marked **[owner]** need the owner's accounts.

## Review Focus

1. A visitor orders for a friend's real email address: the public order list must not show it. Test in Task 1.
2. An order is placed while Render swaps the old container for the new one: the next checkout must succeed. Test in Task 2, live check in Task 7.
3. The first order after more than five idle minutes, when Neon has suspended: it must return 201. Live check in Task 7.
4. The first visit after Render has slept: the catalog must load, or show its error state with a retry, without hanging. Live check in Task 7.
5. The direct stream fails (wrong `CORS_ORIGIN`, blocked host): the scene must poll instead of going offline. Check in Task 4.

---

### Task 1: Mask emails in public order responses

`GET /orders` and `GET /orders/:id` need no sign-in and return `owner`, which holds the recipient's email when the buyer typed one.

**Files:**

- Create: `apps/bff/src/modules/orders/public-owner.ts`
- Modify: `apps/bff/src/modules/orders/orders.controller.ts`, `docs/reference/http-api.md`
- Test: `apps/bff/src/modules/orders/public-owner.spec.ts`, `apps/bff/src/modules/orders/orders.controller.spec.ts`

**Interfaces:**

- Produces: `toPublicOrder(order: Order): Order`

- [ ] **Step 1: Write the failing unit test**

```ts
it.each([
  [{ email: "cara@example.test" }, { email: "c***@***" }],
  [{ username: "ana" }, { username: "ana" }],
  [null, null],
])("%j -> %j", (owner, expected) => {
  expect(toPublicOrder({ ...ORDER, owner }).owner).toEqual(expected);
});
```

- [ ] **Step 2: Write the failing controller tests**: `list()` without `owner` and `get(id)` return `c***@***` for an email-owned order; `list("session")` returns the full email, because the caller typed it.
- [ ] **Step 3: Run** `pnpm --filter @mini-commerce/bff exec vitest run src/modules/orders`. Expected: the new tests fail.
- [ ] **Step 4: Implement** `toPublicOrder` and apply it in those two handlers only. `GET /me/orders` is unchanged.
- [ ] **Step 5: Run the same command.** Expected: PASS.
- [ ] **Step 6: Update** the `owner` row in `docs/reference/http-api.md`, then commit: `fix(bff): mask recipient emails in public order responses`

### Task 2: Survive a second writer on order IDs

Render starts the new container while the old one still takes orders. Each order placed in that window makes one later checkout fail on the new container.

**Files:**

- Modify: `apps/bff/src/modules/orders/orders.service.ts` (`create`)
- Test: `apps/bff/src/modules/orders/orders.service.spec.ts`

**Interfaces:**

- Produces: no API change. Module constant `MAX_ORDER_ID_ATTEMPTS = 25`.

- [ ] **Step 1: Write the failing tests**, where `taken = { code: "P2002", meta: { target: ["orderId"] } }`:
  - `"retries with the next id when the order id is taken"`: `prisma.order.create` rejects twice with `taken`, then resolves; it is called 3 times with three consecutive `orderId` values, and `create()` resolves.
  - `"gives up after 25 taken ids"`: it always rejects with `taken`; `create()` rejects and the mock was called 25 times.
  - `"does not retry other errors"`: it rejects with `new Error("boom")`; the mock was called once.
- [ ] **Step 2: Run** `pnpm --filter @mini-commerce/bff exec vitest run src/modules/orders/orders.service.spec.ts`. Expected: the first two fail.
- [ ] **Step 3: Implement** the retry around ID allocation and insert, only when `isUniqueViolation(err, "orderId")`. The existing `clientRequestId` replay branch stays as it is.
- [ ] **Step 4: Run the same command.** Expected: PASS, including the existing idempotency tests.
- [ ] **Step 5: Commit:** `fix(bff): retry order creation when the order id is taken`

### Task 3: BFF settings for a hosted run

**Files:**

- Create: `apps/bff/src/common/trust-proxy.ts`
- Modify: `apps/bff/src/main.ts`, `apps/bff/prisma/seed.ts`, `docs/reference/configuration.md`
- Test: `apps/bff/src/common/trust-proxy.spec.ts`

**Interfaces:**

- Produces: `parseTrustProxyHops(value: string | undefined): number`; env `TRUST_PROXY_HOPS` (default `0`), `SEED_DEMO_USERS` (default on; exactly `false` disables).

- [ ] **Step 1: Write the failing test**: `undefined` and `""` give `0`; `"1"` gives `1`; `"-1"`, `"1.5"`, `"11"`, and `"true"` throw an error that names `TRUST_PROXY_HOPS`.
- [ ] **Step 2: Run** `pnpm --filter @mini-commerce/bff exec vitest run src/common/trust-proxy.spec.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** the parser. In `main.ts`, create the app as `NestExpressApplication` and call `app.set("trust proxy", hops)`. This makes `req.protocol` report `https` behind Render, so `sid` and `auth` get `Secure`.
- [ ] **Step 4: Run the same command.** Expected: PASS.
- [ ] **Step 5: Make the seed skip** the 12 demo users and the `ord_seed_*` orders when `SEED_DEMO_USERS=false`. Their shared password is published in this repository. Products, `ord_demo`, and asset rows are still seeded.
- [ ] **Step 6: Verify both settings** against a throwaway Postgres container, not the Compose database:
  - After migrate and seed with `SEED_DEMO_USERS=false`: `select count(*) from "User"` returns `0`, and `"Product"` returns `1`.
  - With `TRUST_PROXY_HOPS=1`: `curl -si -H 'X-Forwarded-Proto: https' localhost:<port>/cart | grep -i set-cookie` contains `Secure`. Without the variable it does not.
- [ ] **Step 7: Document** both keys in `configuration.md`, then commit: `feat(bff): add proxy trust and demo user seed settings`

### Task 4: Web build for Vercel

**Files:**

- Modify: `apps/web/next.config.mjs`, `apps/web/vercel.json`, `apps/web/src/lib/sections/section-id.ts`, `apps/web/src/components/system/SectionProvider.tsx`, `apps/web/src/components/system/AppShell.tsx`, `.gitignore`, `.dockerignore`, `docs/reference/configuration.md`
- Delete: `vercel.json` (repository root)
- Test: `apps/web/src/lib/config/next-config.test.ts`, `apps/web/src/lib/sections/section-id.test.ts`

**Interfaces:**

- Produces: `visibleSections(hideGrafana: boolean): readonly SectionId[]`; `parseSectionId(value: string | null, visible?: readonly SectionId[]): SectionId`, where `visible` defaults to `SECTION_IDS`; env `BFF_PUBLIC_URL` and `NEXT_PUBLIC_HIDE_GRAFANA` (exactly `true` hides).

- [ ] **Step 1: Write the failing tests**
  - `next-config.test.ts`, using `vi.stubEnv`, `vi.resetModules`, and a dynamic import: without `BFF_PUBLIC_URL`, `redirects()` resolves to `[]`. With `https://bff.example/` (trailing slash), it resolves to exactly:

```js
[
  {
    source: "/api/bff/visualization/events",
    destination: "https://bff.example/visualization/events",
    permanent: false,
  },
];
```

- `section-id.test.ts`: `visibleSections(true)` equals `["catalog", "orders"]`; `visibleSections(false)` equals `SECTION_IDS`; `parseSectionId("health", visibleSections(true))` returns `"catalog"`.
- [ ] **Step 2: Run** `pnpm --filter @mini-commerce/web test`. Expected: the new tests fail.
- [ ] **Step 3: Implement** both. `AppShell` filters `navLinks` by the visible sections, and `SectionProvider` passes them to `parseSectionId`. Keep the stream route handler, which local and Docker runs still use.
- [ ] **Step 4: Replace `apps/web/vercel.json`** and delete the root file. Vercel advises against `build.env`, so demo mode moves to project settings in Task 7.

```json
{
  "$schema": "https://openapi.vercel.sh/vercel.json",
  "framework": "nextjs",
  "installCommand": "cd ../.. && pnpm install --frozen-lockfile",
  "buildCommand": "rm -rf public/viz && mkdir -p public && cp -R ../visualizer-3d/public public/viz && pnpm build",
  "outputDirectory": ".next"
}
```

- [ ] **Step 5: Ignore** `apps/web/public/viz/` in `.gitignore` and `.dockerignore`. A leftover copy would otherwise override the visualizer container in local runs.
- [ ] **Step 6: Run** `pnpm --filter @mini-commerce/web test && pnpm typecheck && pnpm lint && pnpm format`. Expected: all pass.
- [ ] **Step 7: Verify the hosted layout locally.** Run the Vercel `buildCommand` with `BFF_INTERNAL_URL` and `BFF_PUBLIC_URL` pointing at a local BFF, `NEXT_PUBLIC_HIDE_GRAFANA=true`, then `next start`. In a browser:
  - the scene status reads `live (sse)`, and the stream request goes to the BFF origin;
  - the header has no Health or Load tests entry, and `/?tab=health` opens the catalog;
  - with the BFF's `CORS_ORIGIN` set to another origin, the status reads `live` (polling), not `offline`.
- [ ] **Step 8: Remove `apps/web/public/viz`, document** both keys in `configuration.md`, then commit: `feat(web): build the storefront and visualizer for Vercel`

### Task 5: Move to Node 24

**Files:**

- Modify: `.nvmrc`, `package.json`, `apps/web/package.json`, `apps/bff/Dockerfile`, `apps/web/Dockerfile`, `docs/reference/build-and-deploy.md`

- [ ] **Step 1: Set** `.nvmrc` to `24`; root `engines.node` to `>=24.0.0`; `apps/web` `engines.node` to `24.x`, which selects Vercel's major version; every `node:20-alpine` to `node:24-alpine`; and both "Node 20 or newer" statements in `build-and-deploy.md` to Node 24.
- [ ] **Step 2: Check for leftovers:** `git grep -nE 'node:20|>=20\.0\.0|Node(\.js)? 20' -- ':!docs/superpowers' ':!docs/archive' ':!vendor'`. Expected: no output.
- [ ] **Step 3: Run** `pnpm install --frozen-lockfile && pnpm build && pnpm test && pnpm typecheck`. Expected: all pass, with no lockfile change.
- [ ] **Step 4: Run** `./dev up full && ./dev smoke`. Expected: every check passes.
- [ ] **Step 5: Commit:** `chore: move the workspace and images to Node 24`

### Task 6: Render Blueprint, deploy workflow, and live check

**Files:**

- Create: `render.yaml`, `.github/workflows/deploy-demo.yml`, `scripts/demo/check.mjs`

**Interfaces:**

- Produces: workflow `deploy-demo` with boolean input `seed`; GitHub environment `public-demo` with secrets `DEMO_DATABASE_URL` and `RENDER_DEPLOY_HOOK_URL`; `node scripts/demo/check.mjs <web-url>`, which exits 0 only when every check passes.

- [ ] **Step 1: Create `render.yaml`.** Quote `"off"`, because YAML reads a bare `off` as a boolean.

```yaml
services:
  - type: web
    name: expresso-bff
    runtime: docker
    plan: free
    region: virginia
    dockerfilePath: ./apps/bff/Dockerfile
    dockerContext: .
    healthCheckPath: /health
    autoDeployTrigger: "off"
    envVars:
      - key: PORT
        value: "3001"
      - key: TRUST_PROXY_HOPS
        value: "1"
      - key: DATABASE_URL
        sync: false
      - key: CORS_ORIGIN
        sync: false
```

- [ ] **Step 2: Create `deploy-demo.yml`.** Trigger: `workflow_dispatch` only. Job: runs only on `refs/heads/main`, `environment: public-demo`, `permissions: contents: read`, concurrency group `deploy-demo` without cancellation, and the same checkout, pnpm, and Node setup as `ci.yml`. Steps, in order:
  1. `pnpm --filter @mini-commerce/bff exec prisma migrate deploy` with `DATABASE_URL` from `DEMO_DATABASE_URL`.
  2. When `seed` is true: `pnpm --filter @mini-commerce/bff exec prisma db seed` with `SEED_DEMO_USERS=false`.
  3. `curl --fail --silent --show-error --output /dev/null -X POST "$RENDER_DEPLOY_HOOK_URL"`. When the secret is empty, print a notice and succeed: the first run happens before the Render service exists.
- [ ] **Step 3: Write `scripts/demo/check.mjs`** with Node built-ins only. It prints one `ok` or `FAIL` line per check, each with its duration, and allows 120 seconds per request. It places one real order per run. Checks:
  - `/`, `/viz/index.html`, and `/viz/models/classic_espreso_cup.glb` return 200;
  - `GET /api/bff/products` returns one product;
  - `POST /api/bff/cart/items` returns 201, and its `Set-Cookie` has `Secure` when the URL is `https`;
  - `POST /api/bff/orders` returns 201;
  - `GET /api/bff/visualization/events` returns 307 to another origin, and that URL sends a `data:` frame with `access-control-allow-origin` equal to the web origin;
  - no `owner.email` in `GET /api/bff/orders` differs from the `x***@***` mask.
- [ ] **Step 4: Run it** against the local hosted layout from Task 4 Step 7. Expected: exit 0. Stop the BFF and run it again. Expected: non-zero.
- [ ] **Step 5: Run** `pnpm lint && pnpm format && pnpm pg:test`. Expected: pass.
- [ ] **Step 6: Commit:** `feat: add the public demo deploy workflow and Render Blueprint`

### Task 7: Go live

Follow this order; each step needs a value from the one before it.

- [ ] **Step 1: Merge** `feat/public-demo` into `main` after CI passes and the owner approves.
- [ ] **Step 2: [owner] Neon.** Create a PostgreSQL 18 project in AWS US East (N. Virginia), or the US East region on offer. Copy the **direct** connection string, not the pooled one, and replace its query string with the parameters in Global Constraints.
- [ ] **Step 3: [owner] GitHub.** Create the environment `public-demo`, restrict it to `main`, and add `DEMO_DATABASE_URL`.
- [ ] **Step 4: Migrate and seed:** `gh workflow run deploy-demo.yml -f seed=true`. Expected: the run succeeds and prints the deploy hook notice.
- [ ] **Step 5: [owner] Render.** Create a Blueprint from `main`. Enter the same `DATABASE_URL`, and `https://example.invalid` as a temporary `CORS_ORIGIN`. Stop if Render requires a card. In the Blueprint's settings, set Auto Sync to No. Expected: `https://<service>.onrender.com/health` returns `"status":"ok"`. Save the service's deploy hook as the secret `RENDER_DEPLOY_HOOK_URL`.
- [ ] **Step 6: [owner] Vercel.** Import the repository with Root Directory `apps/web`. Set these variables, then deploy:

| Variable                       | Production | Preview |
| ------------------------------ | ---------- | ------- |
| `BFF_INTERNAL_URL`             | Render URL | unset   |
| `BFF_PUBLIC_URL`               | Render URL | unset   |
| `NEXT_PUBLIC_HIDE_GRAFANA`     | `true`     | `true`  |
| `NEXT_PUBLIC_DEMO_MODE`        | unset      | `true`  |
| `ENABLE_EXPERIMENTAL_COREPACK` | `1`        | `1`     |

Pull request previews then use mock store data and never write to the demo database; their scene shows `offline`.

- [ ] **Step 7: [owner] Set Render's `CORS_ORIGIN`** to the Vercel production origin, without a trailing slash, and let the service restart.
- [ ] **Step 8: Run** `node scripts/demo/check.mjs https://<vercel-domain>`. Expected: exit 0.
- [ ] **Step 9: Test what only the real hosts can show,** and record each result for Task 8:
  - **Neon asleep:** wait 6 minutes while requesting `/health` on Render every minute, then run the check. Expected: the order returns 201. On a 500, stop and lower `max_idle_connection_lifetime`.
  - **Render asleep:** send no traffic for 20 minutes, then open the site in a browser. Record the seconds until the catalog appears, and the status and content type of each `/api/bff/products` response. Expected: it loads, or shows its error state with a working retry.
  - **Idle stream:** leave the scene open and untouched for 6 minutes, then place an order from another browser. Expected: the order appears in the scene.
  - **Deploy overlap:** run `gh workflow run deploy-demo.yml` and place an order every 5 seconds until the new version is live. Expected: no 500. An empty-cart or cart-mismatch response at the swap is expected, because carts live in memory.
  - **Memory:** read the peak in Render's metrics. Expected: below 400 MB.
- [ ] **Step 10: [owner] Update** the repository's homepage URL if the Vercel domain changed.

### Task 8: Document the demo

**Files:**

- Create: `docs/public-demo.md`
- Modify: `docs/README.md`, `README.md`, `docs/reference/build-and-deploy.md`, `docs/architecture/web-entry-point.md`, `docs/project-state/current-system.md`

- [ ] **Step 1: Write `docs/public-demo.md`** as a runbook of steps that were run in Task 7: how to deploy a web change (merge to `main`), how to deploy a BFF or schema change (run `deploy-demo`), how to check it, how to roll back each host, and how to take the demo offline. State the limits a visitor meets, with the measured wake-up time: sleep, carts that reset, and no Grafana. Also state that orders placed on the old container during a deploy stay out of the order list until the next restart.
- [ ] **Step 2: Correct** the statements that describe the Vercel deployment as web-only or that cite the root `vercel.json`, and add the stream redirect to `web-entry-point.md`.
- [ ] **Step 3: Link** the runbook from `docs/README.md` and the demo URL from `README.md`.
- [ ] **Step 4: Run** `pnpm format` and open every changed link. Expected: pass, with no broken link.
- [ ] **Step 5: Commit:** `docs: add the public demo runbook`

## Rollback

- **Web:** promote the previous deployment in Vercel.
- **BFF:** roll back to the previous deploy in Render.
- **Database:** migrations only move forward. Demo data is disposable, so the fallback is a new Neon database, migrated and seeded again.
- **Everything:** suspend the Render service and remove the Vercel production domain. Local development is unaffected.
