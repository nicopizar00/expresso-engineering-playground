# Public demo runbook

The storefront, live orders, and the 3D scene run at
<https://expresso-engineering-playground.vercel.app> on three free plans.
None of them needs a payment card; without one, running out of an allowance stops
the demo instead of creating a bill.

| Host   | Runs                                                     | Where                                          |
| ------ | -------------------------------------------------------- | ---------------------------------------------- |
| Vercel | Web app, and the scene files under `/viz`                | Project with Root Directory `apps/web`         |
| Render | One BFF container, service `expresso-bff`                | <https://expresso-bff.onrender.com>, Virginia  |
| Neon   | PostgreSQL 18, project `expresso-engineering-playground` | AWS US East (N. Virginia), branch `production` |

The browser talks to Vercel, which forwards `/api/bff/*` to Render. The
scene's event stream is the exception: it goes from the browser straight to
Render. [Build and deploy](reference/build-and-deploy.md#public-demo-deployment)
lists the configuration files behind each host.

## What a visitor meets

Measured on the live demo on 2026-12-16:

- **A slow first visit.** Render stops the BFF after 15 minutes without
  traffic. The next visitor sees the page in 0.4 s and loading placeholders
  for 28 s before the catalog appears. No message explains the wait.
- **A slow first order.** Neon suspends after 5 idle minutes. The first order
  after that took 2.9 s; the next took 0.3 s. It succeeds.
- **Carts that reset.** Carts live in the BFF's memory, so a deploy or a
  sleep empties them. Placed orders stay in the database.
- **An empty scene at first.** The scene drops a cup for each order placed
  while it is open, not for earlier ones.
- **No Grafana.** Its tabs are hidden.

## Check the demo

Needs Node 24 or newer. Each run places one real order.

```bash
node scripts/demo/check.mjs https://expresso-engineering-playground.vercel.app
```

Success ends with `All checks passed.` and exit code 0. If the BFF was asleep,
the run takes about half a minute longer. Each request may take up to 120 s.

## Deploy a web or scene change

Merge to `main`. Vercel builds the commit and reports a `Vercel` status on it.
When the status is green, run the check.

A changed project variable takes effect only in a new build. After editing
one, open the latest production deployment in Vercel and choose **Redeploy**
without the build cache.

## Deploy a BFF or schema change

1. Merge to `main` and wait for CI.
2. If the change adds a migration, first run it on a temporary
   `postgres:18-alpine` container, because
   [CI still runs PostgreSQL 16](next-steps/postgres-18.md).
3. Start the workflow. It applies the migrations, then asks Render to deploy
   the same commit:

   ```bash
   gh workflow run deploy-demo.yml --ref main
   ```

   Add `-f seed=true` to load the catalog and assets again. It creates no demo
   accounts.

4. Wait for the service to show **Live** in Render. The workflow succeeds as
   soon as Render accepts the request, which is before the new version runs.
5. Run the check.

Render keeps the old container until the new one is healthy. During a test
deploy, 30 of 30 orders placed every 5 seconds succeeded, and all of them were
in the list afterwards. An order that reaches the old container after the new
one has loaded its order list stays out of that list until the next restart.

## Roll back

These steps come from the hosts' documentation and have not been rehearsed on
this demo.

- **Web:** in Vercel, use **Instant Rollback** on the production deployment.
  The Hobby plan reaches only the previous deployment. New pushes then stay
  off the production domain until you
  [undo the rollback](https://vercel.com/docs/instant-rollback#undo-a-rollback).
- **BFF:** in Render, open a recent successful deploy and choose
  [**Rollback**](https://render.com/docs/rollbacks).
- **Database:** migrations only move forward, so an older BFF must still work
  with the newer schema. Demo data is disposable: the fallback is a new Neon
  project, set up as below.

## Take the demo offline

Also from the hosts' documentation, not rehearsed: in Vercel, open
**Settings > General** and choose
[**Pause Project**](https://vercel.com/docs/projects/managing-projects), which
answers every visit with a 503 error. In Render, suspend `expresso-bff` from
its settings; otherwise its public address keeps accepting orders.

## Set it up again

Each step needs a value from the one before it.

1. **Neon.** Create a PostgreSQL 18 project in AWS US East (N. Virginia). Copy
   the connection string with connection pooling off, and replace everything
   after `?` with:

   ```text
   sslmode=require&connect_timeout=15&max_idle_connection_lifetime=240
   ```

   The last value must stay below 300 seconds, when Neon suspends. Otherwise
   the first query after a suspend fails on a dropped connection.

2. **GitHub.** Create the environment `public-demo`, restricted to `main`.
   Save the string, then migrate and seed:

   ```bash
   gh secret set DEMO_DATABASE_URL --env public-demo
   gh workflow run deploy-demo.yml --ref main -f seed=true
   ```

3. **Render.** Create a Blueprint from `main`. Enter the same string as
   `DATABASE_URL`, and `https://example.invalid` as a temporary `CORS_ORIGIN`.
   In the Blueprint's settings, set **Auto Sync** to **No**. When `/health`
   returns `"status":"ok"`, copy the service's deploy hook and save it:

   ```bash
   gh secret set RENDER_DEPLOY_HOOK_URL --env public-demo
   ```

4. **Vercel.** Import the repository with Root Directory `apps/web` and these
   variables:

   | Variable                       | Production         | Preview |
   | ------------------------------ | ------------------ | ------- |
   | `BFF_INTERNAL_URL`             | The Render address | unset   |
   | `BFF_PUBLIC_URL`               | The Render address | unset   |
   | `NEXT_PUBLIC_HIDE_GRAFANA`     | `true`             | `true`  |
   | `NEXT_PUBLIC_DEMO_MODE`        | unset              | `true`  |
   | `ENABLE_EXPERIMENTAL_COREPACK` | `1`                | `1`     |

   Pull request previews then use mock data and cannot write to the demo
   database.

5. **Render again.** Set `CORS_ORIGIN` to the Vercel domain, with `https://`
   and no slash at the end, and deploy.
6. Run the check.

The connection string and the deploy hook are secrets. Enter them only in
Render and in the GitHub environment.

## When the check fails

| Symptom                                         | Cause and fix                                                                                                                       |
| ----------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| `CORS allows X, not Y` on the event stream      | Render still has another `CORS_ORIGIN`, or it was saved without deploying. Until it is fixed, the scene polls instead of streaming. |
| The site shows data that is not in the database | Demo mode is on, either through `NEXT_PUBLIC_DEMO_MODE` in Production or the **Demo** button in that browser.                       |
| The workflow reports that nothing was deployed  | `RENDER_DEPLOY_HOOK_URL` is missing from the `public-demo` environment.                                                             |
