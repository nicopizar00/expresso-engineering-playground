# Retire Kubernetes implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Remove every Kubernetes command, script, manifest, test, and CI check; archive the Kubernetes documents with their lessons; keep GitHub Actions as the only on-demand CI/CD path.

**Architecture:** A pushed annotated tag pins the last commit with the code. Four documents move verbatim into `docs/archive/kubernetes/` under banners, indexed by a README that carries the lessons. Code and wiring are deleted, an ADR records the decision, and living documents are scrubbed until a grep gate is clean.

**Tech Stack:** Python 3 orchestrator (`scripts/pg`, unittest, ruff 0.7.4), bash, GitHub Actions YAML, Markdown.

**Spec:** `docs/superpowers/specs/2026-12-12-retire-kubernetes-design.md`

## Global Constraints

- Tag: annotated `archive/kubernetes` on `dccec91`, created and pushed before any removal commit.
- Archive directory: `docs/archive/kubernetes/` with `README.md`, `k8s-runtime.md`, `minikube-runbook.md`, `punch-k8s.md`, `infra-k8s.md`.
- Moved documents stay verbatim below their banner; only relative link targets change.
- `vendor/punch/` and everything under `docs/superpowers/` except this plan's spec status line stay untouched.
- Committed text in English; no AI attribution in commits or docs (CLAUDE.md); load `technical-writing` before writing docs; no em or en dashes in new prose.
- Python checks run inside the Punch venv: `. .cache/punch-venv/bin/activate` (host python3 lacks PyYAML).
- Work on branch `chore/retire-kubernetes`; merge to `main` with a merge commit, only when the owner says so.

## Review Focus

1. `./dev perf:<job> --runtime k8s` after removal: must exit non-zero with argparse's "unrecognized arguments" (Task 3 Step 4), never run the job on Compose silently.
2. A bookmarked command (`./dev k8s:up`, `pnpm pg:k8s:up`, `task k8s:up`): must fail as unknown, not half-run (Task 3 Step 4).
3. A reader landing on an archived document from a search: the banner must say retired on purpose, where the code is, and where perf runs live now (Task 2 Step 3).
4. Relative links in moved and edited documents: every one resolves (Task 2 Step 5, Task 5 Step 4).
5. The GitHub perf path: forms stay in sync and a real dispatch passes after the push (Task 6 Steps 3 and 7).

---

### Task 1: Restore point tag

**Files:** none (git refs only)

**Interfaces:**
- Produces: tag `archive/kubernetes` -> `dccec91…` (full SHA from `git rev-parse dccec91`), referenced by Tasks 2 and 4.

- [ ] **Step 1: Confirm `dccec91` holds the code**

Run: `git show dccec91:k8s | head -3 && git show dccec91:infra/argocd/install/kustomization.yaml | head -3 && git show dccec91:scripts/pg/k8s_perf.py | head -3`
Expected: three non-empty excerpts.

- [ ] **Step 2: Create the annotated tag**

Run: `git tag -a archive/kubernetes dccec91 -m "Last commit with the Kubernetes runtime (Argo CD, Argo Workflows, minikube app stack). See docs/archive/kubernetes/README.md."`

- [ ] **Step 3: Verify the tag**

Run: `git rev-parse archive/kubernetes^{commit}` and `git ls-tree -r --name-only archive/kubernetes -- infra/argocd | wc -l`
Expected: the full `dccec91` SHA; `7`.

- [ ] **Step 4: Push the tag (owner approved)**

Run: `git push origin archive/kubernetes`
Expected: `* [new tag] archive/kubernetes -> archive/kubernetes`.

### Task 2: Archive the Kubernetes documents

**Files:**
- Move: `docs/performance/k8s-runtime.md` -> `docs/archive/kubernetes/k8s-runtime.md`
- Move: `docs/minikube-runbook.md` -> `docs/archive/kubernetes/minikube-runbook.md`
- Move: `docs/next-steps/punch-k8s.md` -> `docs/archive/kubernetes/punch-k8s.md`
- Move: `infra/k8s/README.md` -> `docs/archive/kubernetes/infra-k8s.md`
- Create: `docs/archive/kubernetes/README.md`
- Modify: `docs/README.md` (one routing row), spec `## Status` line

**Interfaces:**
- Consumes: tag name and full SHA from Task 1.
- Produces: `docs/archive/kubernetes/README.md` with anchors `#lessons-that-survive` and `#restore-a-file`, linked by Task 4's ADR and Task 5's edits.

- [ ] **Step 1: Branch**

Run: `git switch -c chore/retire-kubernetes`

- [ ] **Step 2: Move the four documents with `git mv`**

Run the four `git mv` commands above. Expected: `git status` shows four renames.

- [ ] **Step 3: Add the banner to each moved document**

Insert directly under the H1 of each file:

```markdown
> **Archived.** Kubernetes was retired from this repository on 2026-12-12 by
> deliberate decision ([ADR 0005](../../adr/0005-retire-kubernetes-runtime.md)).
> The commands below no longer exist; the code is at tag `archive/kubernetes`.
> Perf runs today go through GitHub Actions and Compose:
> [orchestrator](../../performance/orchestrator.md#github-actions-perf-job-and-perf-workflow).
```

- [ ] **Step 4: Rewrite relative links in the moved documents**

Links to files that still exist: recompute the relative path from `docs/archive/kubernetes/`. Links to removed files (`infra/k8s/...`, `infra/argocd/...`, `scripts/pg/k8s*.py`, `scripts/pg/argocd.py`, `k8s`): replace the link with the plain path in backticks followed by ` (at tag `archive/kubernetes`)` on first occurrence per document. Links among the four archived documents point at their new names. Body text otherwise unchanged.

- [ ] **Step 5: Check links resolve**

Run a small script in the scratchpad that extracts every `](relative)` target from the five archive files and checks `os.path.exists` from each file's directory (ignore `http`, `#`-only, and `mailto`).
Expected: zero missing targets (`ADR 0005` resolves after Task 4; re-run this check in Task 5 Step 4).

- [ ] **Step 6: Write `docs/archive/kubernetes/README.md`**

Load `technical-writing`. Sections, conclusion first:
- H1 `Kubernetes archive`; one opening paragraph: retired 2026-12-12, GitHub Actions is the only on-demand path, link ADR 0005.
- `## What existed`: minikube app stack (core + web + viz); Argo Workflows running Punch jobs, with SeaweedFS and the minikube registry addon as local S3 and ECR stand-ins; Argo CD syncing both from GitHub with a PostSync smoke; the `./k8s` bash front end.
- `## Terms`: one line each for Punch (this repo's k6 job engine, `vendor/punch`) and Argo (Argo Workflows runs container workflows on Kubernetes; Argo CD syncs cluster state from git).
- `## Restore a file`: `git show archive/kubernetes:<path>`, the full SHA, and `git ls-tree -r --name-only archive/kubernetes -- infra/k8s infra/argocd`.
- `## Lessons that survive`: portable prose, one bullet per lesson, each traced to its source section in `punch-k8s.md` ("Found during acceptance") or `k8s-runtime.md`. Must include pod uid 12345 for Argo inputs, the SeaweedFS empty `datasets/` folder breaking optional directory inputs, and why thin WorkflowTemplates mirrored the Punch job YAMLs (the cluster never read the Punch YAML; `test_k8s_jobs.py` kept them equal). Add every other gotcha those sections record; invent none.
- `## Documents`: links to the four archived files and to `../../superpowers/specs/2026-10-13-punch-k8s-native-design.md` and `../../superpowers/plans/2026-10-13-punch-k8s-native.md`.

- [ ] **Step 7: Route from the docs index; mark the spec approved**

`docs/README.md`: replace the minikube-runbook row with `| Retired Kubernetes runtime (history, lessons, restore) | [archive/kubernetes/](archive/kubernetes/README.md) |`, keeping table alignment. Spec status line: `Approved 2026-12-12.` replacing `Proposed 2026-12-12.`

- [ ] **Step 8: Dash check and commit**

Run: `grep -n -E '—|–' docs/archive/kubernetes/README.md` -> no output.

```bash
git add -A docs/archive docs/README.md docs/performance docs/next-steps docs/minikube-runbook.md infra/k8s/README.md docs/superpowers/specs/2026-12-12-retire-kubernetes-design.md docs/superpowers/plans/2026-12-12-retire-kubernetes.md
git commit -m "docs(archive): move Kubernetes docs to docs/archive/kubernetes with lessons index"
```

### Task 3: Remove the Kubernetes code and wiring

**Files:**
- Delete: `k8s`, `scripts/pg/k8s.py`, `scripts/pg/k8s_perf.py`, `scripts/pg/argocd.py`, `scripts/pg/tests/test_k8s.py`, `scripts/pg/tests/test_k8s_cli.py`, `scripts/pg/tests/test_k8s_jobs.py`, `scripts/pg/tests/test_k8s_perf.py`, `scripts/pg/tests/test_argocd.py`, `infra/k8s/`, `infra/argocd/`
- Modify: `scripts/pg/perf.py:1-51`, `scripts/pg/cli.py:87-120,185-190,218`, `scripts/pg/paths.py:33`, `package.json:35-40`, `Taskfile.yml:100-129`, `.github/workflows/ci.yml:153-179`

**Interfaces:**
- Produces: `pg.perf.run(name: str, args: Sequence[str]) -> int` returning `run_k6(name, args, default_port=JOBS[name])` unchanged in signature.

- [ ] **Step 1: Baseline test count**

Run: `. .cache/punch-venv/bin/activate && pnpm pg:test 2>&1 | tail -3`
Expected: `OK`; note the test count N.

- [ ] **Step 2: Delete files and directories**

Run: `git rm -r -q k8s scripts/pg/k8s.py scripts/pg/k8s_perf.py scripts/pg/argocd.py scripts/pg/tests/test_k8s.py scripts/pg/tests/test_k8s_cli.py scripts/pg/tests/test_k8s_jobs.py scripts/pg/tests/test_k8s_perf.py scripts/pg/tests/test_argocd.py infra/k8s infra/argocd`

- [ ] **Step 3: Edit the wiring**

- `perf.py`: remove the `--runtime` sentence from the module docstring, `RUNTIMES`, `split_runtime`, and the runtime branch; `run()` returns `run_k6(name, list(args), default_port=JOBS[name])`; drop now-unused imports (`Tuple`, `List` if unused).
- `cli.py`: remove `_k8s_up`, `_k8s_forward`, `_k8s_status`, `_k8s_down`, `_k8s_perf_up`, `_argocd_up`, their six registry entries, and the `perf:* --runtime k8s` usage line.
- `paths.py`: remove `K8S_DIR`.
- `package.json`: remove the six `pg:k8s:*` / `pg:argocd:up` scripts.
- `Taskfile.yml`: remove the `# ── Kubernetes (minikube)` section header and its six tasks.
- `ci.yml`: remove the `k8s-manifests` job; confirm no other job `needs:` it.

- [ ] **Step 4: Verify behavior**

Run each, inside the venv:
- `./dev k8s:up; echo "exit $?"` -> usage text and non-zero exit.
- `./dev perf:http-cart --runtime k8s; echo "exit $?"` -> `unrecognized arguments: --runtime k8s`, exit 2, no Docker call.
- `./dev help | grep -i -E 'k8s|argo|kube'` -> no output.
- `pnpm run 2>/dev/null | grep -E 'pg:(k8s|argocd)'` -> no output.
- `task --list 2>/dev/null | grep -E 'k8s|argocd'` -> no output (skip if `task` is not installed; say so).

- [ ] **Step 5: Tests and ruff**

Run: `. .cache/punch-venv/bin/activate && pnpm pg:test 2>&1 | tail -3 && uvx ruff@0.7.4 check scripts/pg && uvx ruff@0.7.4 format --check scripts/pg`
Expected: `OK` with fewer tests than N (the five deleted files' tests gone, nothing else failing); ruff clean.

- [ ] **Step 6: Commit**

```bash
git add -A
git commit -m "chore(k8s)!: remove Kubernetes runtime, Argo CD, Argo Workflows, and minikube stack

BREAKING CHANGE: ./k8s, ./dev k8s:*, ./dev k8s:perf:up, ./dev argocd:up,
their pnpm/task aliases, and perf --runtime k8s are gone. The code is at
tag archive/kubernetes; see docs/archive/kubernetes/README.md."
```

### Task 4: ADR 0005

**Files:**
- Create: `docs/adr/0005-retire-kubernetes-runtime.md` (from `docs/adr/0000-template.md`)
- Modify: `docs/adr/README.md` (index line)

**Interfaces:**
- Consumes: `docs/archive/kubernetes/README.md#lessons-that-survive` (Task 2), tag `archive/kubernetes` (Task 1).

- [ ] **Step 1: Write the ADR**

Load `technical-writing`. Title `0005. Retire the Kubernetes runtime`; Status `Accepted`; Date `2026-12-12`; Deciders as in 0004. Half a page:
- Context: the Kubernetes POC (minikube app stack, Argo Workflows runtime for Punch, Argo CD) ran beside the GitHub Actions perf path, which needs no cluster; the owner chose to simplify on-demand execution to GitHub Actions only.
- Decision: remove all Kubernetes from this repository; archive its documents in `docs/archive/kubernetes/`; tag `archive/kubernetes` keeps the code restorable. Punch's own Kubernetes runtime in `vendor/punch` is out of scope.
- Consequences: one on-demand path (`perf-job`, `perf-workflow`); fewer commands, tests, and CI jobs; Phase 3 service extraction that needs a cluster starts from the archive lessons (link) and the tag, not from live manifests.

- [ ] **Step 2: Index it**

`docs/adr/README.md`: add `- [0005 — Retire the Kubernetes runtime](./0005-retire-kubernetes-runtime.md) — Accepted` after 0004, matching the existing index style.

- [ ] **Step 3: Commit**

```bash
git add docs/adr
git commit -m "docs(adr): record retirement of the Kubernetes runtime (0005)"
```

### Task 5: Scrub the living documents

**Files (modify):** `CLAUDE.md`, `README.md`, `docs/architecture/README.md`, `docs/architecture/containers.md`, `docs/architecture/processes.md`, `docs/architecture/punch-implementation.md`, `docs/architecture/orchestrator-python.md`, `docs/cli-reference.md`, `docs/coverage.md`, `docs/unknowns.md`, `docs/performance/orchestrator.md`, `docs/project-state/current-system.md`, `docs/reference/build-and-deploy.md`, `docs/reference/integrations.md`, `docs/reference/configuration.md`, `docs/reference/data-and-state.md`, `docs/next-steps/README.md`, `docs/next-steps/load-profiles.md`, `docs/next-steps/perf-run-ux.md`, `docs/next-steps/hot-status.md`, `tests/performance/k6/README.md`, `apps/visualizer-3d/README.md`, `apps/visualizer-3d/Dockerfile`, `apps/visualizer-3d/nginx/default.conf.template`

- [ ] **Step 1: Edit each file**

Load `technical-writing`. Per file, remove Kubernetes commands, rows, sentences, and links; rewrite a sentence only where removal leaves it broken (for example "Compose and Kubernetes set X" becomes "Compose sets X"). Specific calls:
- `CLAUDE.md`: drop the four `k8s`/`argocd`/`./k8s` lines from the developer loop and the "Kubernetes runtime" bullet under Performance engineering.
- `docs/next-steps/README.md`: remove thread 6 (Punch on Kubernetes) from the open list; if the file keeps a Done or Retired list, add one line there linking `../archive/kubernetes/README.md`.
- `docs/reference/configuration.md` and `docs/reference/data-and-state.md`: drop `infra/k8s` from the drift-anchor lists and drop Kubernetes-only rows (PVCs, object store); keep the pinned commit as is.
- Visualizer comments: keep the nginx resolver fact (it ignores search domains and `/etc/hosts`), drop the Kubernetes Service FQDN example.
- `tests/performance/k6/README.md`: drop the `--runtime k8s` paragraph.

- [ ] **Step 2: Grep gate**

Run: `git grep -n -i -E 'k8s|kubernetes|minikube|argo|kubectl|kustomiz|seaweed' -- ':!vendor' ':!pnpm-lock.yaml' ':!docs/archive' ':!docs/superpowers' ':!docs/adr/0005-retire-kubernetes-runtime.md'`
Expected: no output. If a hit remains, remove it or, when it is not about this runtime (an unrelated word match), list it with a one-line reason in the commit body.

- [ ] **Step 3: Dash check on edited prose**

Run: `git diff main -U0 -- '*.md' | grep -E '^\+' | grep -n -E '—|–'`
Expected: no output from lines this branch added (existing dashes elsewhere are left alone).

- [ ] **Step 4: Link check across touched documents**

Re-run the Task 2 Step 5 script over `docs/archive/kubernetes/*.md`, `docs/adr/0005-retire-kubernetes-runtime.md`, and every file from this task's list that is Markdown, plus any file that linked to a moved document (`git grep -n -E 'k8s-runtime\.md|minikube-runbook\.md|punch-k8s\.md|infra/k8s/README\.md' -- ':!docs/superpowers' ':!docs/archive'` -> no output).
Expected: zero missing targets.

- [ ] **Step 5: Format and commit**

Run: `pnpm format` (Prettier gate). Expected: passes; if it fails on touched Markdown, run the repo's Prettier write command on those files only and re-run.

```bash
git add -A
git commit -m "docs: remove Kubernetes from living documentation"
```

### Task 6: Teardown, full verification, push

**Files:** none

- [ ] **Step 1: Delete the local cluster (owner approved)**

Run: `minikube delete -p mini-commerce && minikube profile list`
Expected: delete succeeds; profile list no longer shows `mini-commerce`.

- [ ] **Step 2: Repo gates**

Run: `pnpm lint && pnpm format && pnpm typecheck`
Expected: all pass.

- [ ] **Step 3: Perf forms in sync**

Run: `. .cache/punch-venv/bin/activate && ./dev perf:forms --check`
Expected: exit 0.

- [ ] **Step 4: Stack smoke**

Run: `./dev up && ./dev smoke`
Expected: all smoke checks pass. Leave the stack as found afterwards (`./dev down` if it was down before).

- [ ] **Step 5: Restore drill**

Run: `git show archive/kubernetes:infra/k8s/kustomization.yaml | head -3 && git show archive/kubernetes:scripts/pg/tests/test_k8s.py | head -3`
Expected: non-empty excerpts.

- [ ] **Step 6: Push the branch and watch CI**

Run: `git push -u origin chore/retire-kubernetes`, then `gh run watch` on the `ci` run for the branch.
Expected: every job green; no `k8s-manifests` job present.

- [ ] **Step 7: One GitHub perf dispatch (ask the owner first)**

With the owner's go-ahead: `gh workflow run perf-job.yml --ref chore/retire-kubernetes -f job=http-purchase -f load=quick`, then `gh run watch`.
Expected: run succeeds and uploads the `perf-<run_id>-<attempt>` artifact.

- [ ] **Step 8: Hand off for merge**

Use superpowers:finishing-a-development-branch. Merge to `main` with a merge commit only on the owner's word.
