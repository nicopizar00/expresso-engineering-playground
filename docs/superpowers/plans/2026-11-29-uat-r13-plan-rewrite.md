# UAT R13 Plan Rewrite Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Rewrite `docs/uat/web-app-uat.md` so a browser run against the current product reports no plan drift, and prove it with a run.

**Architecture:** Documentation only. The 2026-05-29 execution log moves to its own run file; WEB-UAT-01 to WEB-UAT-14 are rewritten and WEB-UAT-15 and WEB-UAT-16 added, every expected result traced to code; a Playwright run of the new plan is recorded beside the earlier runs.

**Tech Stack:** Markdown, Docker Compose stack, Chromium through the Playwright MCP server.

**Spec:** [`docs/superpowers/specs/2026-11-29-uat-r13-plan-rewrite-design.md`](../specs/2026-11-29-uat-r13-plan-rewrite-design.md)

## Global Constraints

- Load the `technical-writing` skill; no em or en dashes, sentence-case headings, no delivery history in the plan.
- English; no credentials: link to `docs/next-steps/login.md` for the demo password.
- Historical runs are moved unchanged, never edited.
- Product code is not changed (R14 owns the Demo Mode fixture).
- Status lines keep the `walkthrough-uat.md` format: `[PASS]`, `[FAIL]`, `[DRIFT]`, `[SKIP]`.

## Review Focus

1. Stale database: `ord_seed_ana_1` is hot only right after a seed; WEB-UAT-15 must create its own hot order instead of relying on it. Checked in Task 3's run.
2. Cool-down: `ORDER_COOL_DOWN_SECONDS=30` must reach the BFF container (`infra/docker/compose.yaml:49`); the run reads it back from `GET /orders/<id>` (`coolsAt - placedAt`).
3. Case order: a signed-in session changes the checkout default to Me and adds My account; WEB-UAT-15 runs after 01 to 14 and ends signed out. Checked in Task 3.
4. Phone width: the Demo toggle is hidden below 640 px (`sm:flex` in `AppShell.tsx`); WEB-UAT-16 must reach it through the mobile menu, or not need it.
5. A run on a busy database (thousands of orders): This browser and All orders must still identify the new order; the run's database has over 14,000 orders.

---

### Task 1: Move the 2026-05-29 log to its own run file

**Files:** Create `docs/uat/web-app-uat-run-2026-05-29.md`. Modify `docs/uat/web-app-uat.md` (remove everything from `## Execution Log - 2026-05-29` to the end; the `## Runs` list links both run files), `docs/next-steps/uat-remediation.md:3` (source link to the new file).

- [ ] **Step 1: Check.** `grep -c "Execution Log" docs/uat/web-app-uat.md` → Expected: 1 (before).
- [ ] **Step 2: Move.** New file: a `# Web app UAT run: 2026-05-29` heading, one line saying it is the shell-only run of the plan as it stood then, then the moved sections byte-for-byte with their headings demoted one level where needed.
- [ ] **Step 3: Verify.** `grep -c "Execution Log" docs/uat/web-app-uat.md` → 0; `diff <(git show HEAD:docs/uat/web-app-uat.md | sed -n '/^## Execution Log/,$p' | grep -v '^#') <(sed -n '/Environment:/,$p' docs/uat/web-app-uat-run-2026-05-29.md | grep -v '^#')` → no output except heading changes.
- [ ] **Step 4: Commit** `docs(uat): move the 2026-05-29 run into its own record`.

### Task 2: Rewrite the plan

**Files:** Modify `docs/uat/web-app-uat.md` (title, Scope, Preconditions, Journeys, WEB-UAT-01 to WEB-UAT-16).

- [ ] **Step 1: Stale-term check (fails now).** `grep -nE "Your Name|My orders|Look Up Order|cube|sphere|marker|Mock Data|quantity controls|Increase quantity|Web UAT Customer|formerly|pinned above|pnpm pg:smoke" docs/uat/web-app-uat.md` → Expected: matches.
- [ ] **Step 2: Rewrite** per the spec's Design list. Preconditions: start command `ORDER_COOL_DOWN_SECONDS=30 docker compose --profile web --profile viz -f infra/docker/compose.yaml up -d --build --wait bff web visualizer-3d`, `./dev smoke` (24 checks), viewport 1440 x 900 unless a case says otherwise, test data `ord_demo`, `does-not-exist`, the `ana` demo account (password in `login.md`). WEB-UAT-15: sign in as `ana`, Order for Me, the hot coffee banner and its View, the My account tab, sign out. WEB-UAT-16: 390 x 844 and 844 x 390 and 1024 x 768, per the R9 spec's table: no page scroll, Add reachable, scene on screen after Add, Proceed to Checkout brings Place Order into view.
- [ ] **Step 3: Verify.** Step 1's grep → no matches; `grep -nP "\x{2014}|\x{2013}| -- " docs/uat/web-app-uat.md` → no matches; every `##`/`###` heading sentence case.
- [ ] **Step 4: Commit** `docs(uat): rewrite the web app UAT plan for the current product`.

### Task 3: Run the plan and record it

**Files:** Create `docs/uat/web-app-uat-run-2026-11-29.md`. Modify `docs/uat/web-app-uat.md` (only where the run shows the plan is wrong; the `## Runs` list), `docs/next-steps/uat-remediation.md` (R13 done, new R14 row, validation results), `docs/next-steps/README.md` (item 1).

- [ ] **Step 1: Stack.** Run the Preconditions start command and `./dev smoke`. Expected: services healthy, 24 of 24.
- [ ] **Step 2: Run** WEB-UAT-01 to WEB-UAT-16 in Chromium through Playwright, in order. Read cool-down back from an order's `coolsAt - placedAt` (Expected: 30 s). For every `[DRIFT]` that is the plan being wrong, fix the plan and rerun that case; record the line from the rerun.
- [ ] **Step 3: Record** the run in the 2026-11-28 run file's format: Environment, Results, Summary, Runtime, Failure detail, Drift register. Expected: no plan drift.
- [ ] **Step 4: Tracker.** R13 `done` with the run link; R14 row: Demo Mode fixture (7 products in USD, 3-line Cart Filled) differs from the one-cup domain, `apps/web/src/lib/api/mock-data.ts`, `pending`; one row per new product finding the run raises. README item 1 names what remains.
- [ ] **Step 5: Verify** links: every relative link in the four changed or created docs resolves (`ls` each target). Dash check as Task 2 Step 3.
- [ ] **Step 6: Commit** `docs(uat): record the 2026-11-29 run of the rewritten plan`.
