# Deploy and load the public demo

Part 1 puts the storefront online on three free plans, in the order used on
2026-12-16. Part 2 sends load to it with Punch; read its limits before
running anything above `--quick`.

The [public demo runbook](public-demo.md) covers daily work on a demo that is
already online: redeploying, rolling back, and taking it offline.

## Part 1: deploy the stack

You need accounts on Neon, Render, and Vercel, admin access to the GitHub
repository, a signed-in `gh`, and Node 24. The free plans are enough. Do not
add a payment card: without one, running out of an allowance stops the demo
instead of creating a bill.

Deploy from `main`. Follow the order, because each step produces a value that
a later step needs:

| Value                    | Comes from | Used in           | Secret |
| ------------------------ | ---------- | ----------------- | ------ |
| Neon connection string   | Step 1     | Steps 2 and 3     | Yes    |
| Render deploy hook       | Step 3     | Step 3, in GitHub | Yes    |
| Render service address   | Step 3     | Step 4            | No     |
| Vercel production domain | Step 4     | Steps 5 and 6     | No     |

Enter the two secrets only in Render and in the GitHub environment.

### Step 1: create the database in Neon

1. Create a project with PostgreSQL 18 in AWS US East (N. Virginia), the
   region closest to the Render service.
2. Choose **Connect**, turn **connection pooling** off, and copy the
   connection string.
3. Replace everything after `?` in the string with:

   ```text
   sslmode=require&connect_timeout=15&max_idle_connection_lifetime=240
   ```

   Keep the last value below 300 seconds, which is when Neon suspends. Above
   it, the first order after a quiet period can fail on a dropped connection.

Skip the `neon init` command that Neon suggests. It writes the demo
credentials to your local `.env` and adds packages to the repository.

### Step 2: create the tables from GitHub

1. Create the environment `public-demo` and limit it to `main`:

   ```bash
   gh api -X PUT 'repos/{owner}/{repo}/environments/public-demo' --input - <<'JSON'
   {"deployment_branch_policy":{"protected_branches":false,"custom_branch_policies":true}}
   JSON
   gh api -X POST 'repos/{owner}/{repo}/environments/public-demo/deployment-branch-policies' \
     -f name=main -f type=branch
   ```

2. Save the connection string. The command asks for the value, so it stays
   out of your shell history:

   ```bash
   gh secret set DEMO_DATABASE_URL --env public-demo
   ```

3. Create the tables and load the catalog:

   ```bash
   gh workflow run deploy-demo.yml --ref main -f seed=true
   ```

The run succeeds with the notice `RENDER_DEPLOY_HOOK_URL is not set, so
nothing was deployed.` That is expected here: Render does not exist yet.

### Step 3: start the BFF on Render

1. Choose **New > Blueprint**, connect the repository, and select `main`.
   Render reads the service from `render.yaml`.
2. Enter the two values it asks for:
   - `DATABASE_URL`: the string from step 1.
   - `CORS_ORIGIN`: `https://example.invalid`, until step 5.
3. Deploy, then set **Auto Sync** to **No** in the Blueprint's settings.
   Otherwise a push that changes `render.yaml` deploys before the migrations
   run.
4. Open `https://<service>.onrender.com/health`. It must show
   `"status":"ok"`.
5. Copy the **Deploy Hook** from the service's settings and save it:

   ```bash
   gh secret set RENDER_DEPLOY_HOOK_URL --env public-demo
   ```

### Step 4: publish the web app on Vercel

1. Import the repository on the Hobby plan and set **Root Directory** to
   `apps/web`. Leave the build settings alone; `apps/web/vercel.json` has them.
2. Add the variables **before** the first deploy. Vercel reads them while it
   builds, so adding them later changes nothing until you redeploy.

   | Variable                       | Production         | Preview |
   | ------------------------------ | ------------------ | ------- |
   | `BFF_INTERNAL_URL`             | The Render address | unset   |
   | `BFF_PUBLIC_URL`               | The Render address | unset   |
   | `NEXT_PUBLIC_HIDE_GRAFANA`     | `true`             | `true`  |
   | `NEXT_PUBLIC_DEMO_MODE`        | unset              | `true`  |
   | `ENABLE_EXPERIMENTAL_COREPACK` | `1`                | `1`     |

   The Preview column makes pull request builds use mock data instead of
   writing to the demo database. `NEXT_PUBLIC_DEMO_MODE` in Production would
   show mock data on the live site.

3. Deploy, and copy the production domain, not the longer address of that one
   deployment.

### Step 5: let the web app open the event stream

In Render, open the service's **Environment** page and set `CORS_ORIGIN` to
the Vercel domain, with `https://` and no slash at the end. Save with an option
that also deploys; **Save only** leaves the running service unchanged.

### Step 6: check the result

```bash
node scripts/demo/check.mjs https://<project>.vercel.app
```

Eight checks must pass. Each run places one real order. If one fails, see
[When the check fails](public-demo.md#when-the-check-fails).

## Part 2: load the demo with Punch

> [!WARNING]
> Punch places real orders on a public site. On the live demo, stay at
> `--quick` and aim at Render, never at Vercel. Larger loads can get an
> account suspended, slow the site for visitors, and make every later wake-up
> slower.

### What the hosts allow

- **Vercel** [permits load testing](https://vercel.com/docs/production-checklist#load-testing)
  only on the Enterprise plan with prior authorization. The demo is on Hobby,
  so no load may go through the Vercel domain, including its `/api/bff` path.
- **Render** forbids an "unreasonable or disproportionately large load" and may
  suspend the account
  ([acceptable use policy](https://render.com/acceptable-use)). It gives no
  number. `--quick` sends 30 requests in 10 seconds.

### Prepare once

You need Docker running and Python 3.

```bash
git submodule update --init --recursive
python3 -m venv .cache/punch-venv
. .cache/punch-venv/bin/activate
python3 -m pip install -r vendor/punch/requirements.txt
docker compose -f infra/docker/compose.performance.yaml build k6
```

In a new terminal, repeat only the `activate` line.

### Run a safe load

1. Wake the demo, so that the start of Render and Neon does not distort the
   results:

   ```bash
   node scripts/demo/check.mjs https://expresso-engineering-playground.vercel.app
   ```

2. Point Punch at Render and run one purchase, then five:

   ```bash
   export BASE_URL=https://expresso-bff.onrender.com
   ./dev perf:http-purchase
   ./dev perf:http-purchase --quick
   ```

   Before you confirm each Docker run, check that the `Target` line shows the
   Render address.

3. Optionally, run carts, orders, and order status as one workflow. It places
   five more orders and starts without asking:

   ```bash
   ./dev perf:workflow http-cart:quick http-orders:quick http-orders-status:quick
   ```

4. Clear the target, or your next local run also goes to the live demo:

   ```bash
   unset BASE_URL
   ```

A passing run ends with `k6 http-purchase completed.` On 2026-12-16,
`--quick` against Render had no errors and 90% of its requests took 177 ms or
less. The message `can't shutdown OpenTelemetry metric provider` only
means that the local Grafana stack is off. Reports are in
`tests/performance/k6/reports/`.

### Which jobs work on the demo

| Job                                                                 | On the demo                | Reason                                                                               |
| ------------------------------------------------------------------- | -------------------------- | ------------------------------------------------------------------------------------ |
| `http-purchase`, `http-cart`, `http-orders`, `http-orders-status`   | Yes, at `--quick`          | They call Render directly.                                                           |
| `browser-purchase`, `browser-cart`                                  | One visit, as a check only | They open the Vercel site. Set `BASE_URL` to the Vercel domain and add no load flag. |
| `http-purchase-registered`, `http-auth-login`, `http-me-hot-status` | No                         | They use the demo accounts, which the demo does not have. A login returns 401.       |

Do not mix browser and HTTP jobs in one workflow here: every step gets the
same `BASE_URL`. The `perf-job` and `perf-workflow` forms on GitHub cannot
reach the demo; they always test the stack on their own runner.

### Why higher loads are a problem

These `http-purchase` runs used a local copy of the demo with Render's limits
(0.1 CPU, 512 MB) and PostgreSQL 18. They were not run on the live demo, where
the numbers will differ.

| Load                                             | Orders left behind | 90% of requests within | Slowest | Failed requests | On the live demo                                                        |
| ------------------------------------------------ | ------------------ | ---------------------- | ------- | --------------- | ----------------------------------------------------------------------- |
| `--quick`                                        | 5                  | 0.2 s                  | 0.3 s   | 0%              | Yes                                                                     |
| `--baseline` (5 users, 3 min)                    | 535                | 0.2 s                  | 1.9 s   | 0%              | Avoid; if you must, run it once and [clean up](#remove-the-test-orders) |
| `--config 5-vu-5m` (5 users, 5 min)              | 905                | 0.3 s                  | 2.8 s   | 0%              | No                                                                      |
| `--executor constant-vus --vus 20 --duration 2m` | 343                | 2.1 s                  | 15.8 s  | 0%              | No                                                                      |
| `--executor constant-vus --vus 50 --duration 2m` | 297                | 5.2 s                  | 60.0 s  | 1.2%            | No                                                                      |

- **No run got past 18 requests per second.** Five users already reach that.
  With 20 or 50, everyone waits longer and fewer orders get through.
- **The cost stays after the run.** Orders are never removed, and the BFF loads
  all of them each time it starts. The copy started in 36 to 38 s with
  almost no orders and in 43 to 51 s with about 2,000. On the demo, a slower
  start means a longer wait on the first visit after every sleep.
- **Memory was not the limit.** No run was stopped for using too much.

For capacity questions, run these loads on the local stack instead. To give it
Render's limits:

```bash
./dev up
docker update --cpus 0.1 --memory 512m --memory-swap 512m docker-bff-1
./dev perf:http-purchase --baseline
```

To lift the limits, run `docker rm -f docker-bff-1`, then `./dev up`.

### Remove the test orders

Rehearsed on the local copy, not on Neon. The command deletes **every** order
placed since the given time, including those of visitors. Treat it as
permanent.

1. Note the UTC time before the load run.
2. In Neon's SQL editor, count first, then delete:

   ```sql
   SELECT count(*) FROM "Order" WHERE "placedAt" >= '2026-12-16 13:30:00';
   DELETE FROM "Order" WHERE "placedAt" >= '2026-12-16 13:30:00';
   ```

3. Restart the BFF, which keeps showing the deleted orders until then:

   ```bash
   gh workflow run deploy-demo.yml --ref main
   ```

[Orders scaling](next-steps/orders-scaling.md) tracks a permanent fix for
load-test orders.
