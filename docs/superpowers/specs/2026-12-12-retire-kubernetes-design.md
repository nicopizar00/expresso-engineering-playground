# Retire Kubernetes design

## Status

Approved 2026-12-12. The owner chose the scope (remove all Kubernetes) and
delegated the archive approach to a review council; the archive decisions
below are its rulings.

## Outcome

The repository stops running anything on Kubernetes. Argo CD, Argo
Workflows, and the minikube app stack go, with every command, script,
manifest, test, and CI check that serves them. GitHub Actions stays the only
on-demand CI/CD path: `perf-job.yml` and `perf-workflow.yml` dispatch to
`_perf-execute.yml`, which starts the Compose stack on the runner. That path
references no Kubernetes file today and does not change.

What the Kubernetes work taught survives as documents in
`docs/archive/kubernetes/`, a short ADR, and an annotated git tag
`archive/kubernetes` on the last commit that holds the code.

## Why

The owner asked to simplify on-demand CI/CD execution, retire the Argo
features completely, archive them as documents, and keep only GitHub
Actions. Asked whether the minikube app stack (no Argo, but sharing `./k8s`,
cluster sizing, and the kubeconform job) should stay, the owner chose to
remove all Kubernetes.

## Goals

- No Kubernetes command, flag, script, manifest, test, or CI job remains.
- A reader of any living document finds no instruction that no longer works.
- The lessons (design reasons and live gotchas) are findable in one short
  README, without reading the 439-line runtime document.
- Any removed file can be restored with one `git show` against a named,
  pushed tag.

## Non-goals

- Punch's own Kubernetes runtime in `vendor/punch/k8s/` and its ADR 0006.
  Punch is a separate repository; Expresso stops using that runtime and
  leaves it untouched.
- Redesigning the GitHub perf workflows.
- Editing dated records under `docs/superpowers/` (specs and plans). They
  stay as history; the archive README links them.

## Anti-goals

- Snapshot copies of manifests or scripts inside the archive. Git history
  holds them; copies would go stale, stay unvalidated once kubeconform is
  gone, and keep turning up in grep.
- Archived documents that read as current instructions.

## Approaches

| Option | What it adds | Trade-off | Ruling |
|---|---|---|---|
| A | Delete code; move the four Kubernetes documents into the archive with banners; README index with the last-code SHA; ADR 0005; scrub living docs | Restore pointer is a bare SHA in prose | Base |
| B | A plus snapshot copies of manifests and scripts in the archive | Dead YAML and bash that rot and pollute grep | Rejected |
| C | A plus an annotated tag `archive/kubernetes`, pushed | One outward push; no files added | **Chosen** |

The council rejected B unanimously. It chose C over A because a named tag
is discoverable with `git tag -l` and keeps the commit reachable whatever
happens to history. Merges here use real merge commits, so the squash risk
does not apply, but the tag still gives the restore point a name. The
council also ruled that all four documents move verbatim (no folding into a
summary), because the runbooks carry procedural detail a summary drops.

## Design

### Restore point

Tag `dccec91` (current `main`, the last commit with all Kubernetes code) as
an annotated tag `archive/kubernetes`, before any removal commit. Verify
that `git show archive/kubernetes:infra/argocd/install/kustomization.yaml`
and `git show archive/kubernetes:k8s` return content, then push the tag. The
archive README records both the tag name and the full SHA.

### Archive

`docs/archive/kubernetes/` holds:

| File | Source (moved with `git mv`) |
|---|---|
| `README.md` | New: the index |
| `k8s-runtime.md` | `docs/performance/k8s-runtime.md` |
| `minikube-runbook.md` | `docs/minikube-runbook.md` |
| `punch-k8s.md` | `docs/next-steps/punch-k8s.md` |
| `infra-k8s.md` | `infra/k8s/README.md` |

Each moved document gets a one-line banner at the top: the owner retired
Kubernetes on purpose on 2026-12-12, its commands no longer exist, the code
is at tag `archive/kubernetes`, and current perf runs go through GitHub
Actions (link to
[`docs/performance/orchestrator.md`](../../performance/orchestrator.md#github-actions-perf-job-and-perf-workflow)).
The body stays verbatim.

The README states, conclusion first:

- what existed, in one line each: the minikube app stack, Argo Workflows
  running Punch jobs (with SeaweedFS and the registry addon as local S3 and
  ECR stand-ins), Argo CD syncing both from GitHub with a PostSync smoke;
- one-line definitions of Punch and Argo for a reader new to both;
- why it was retired, linking ADR 0005;
- how to restore a file: `git show archive/kubernetes:<path>`, with the SHA;
- lessons that survive, as portable prose drawn from the "Found during
  acceptance" section of `punch-k8s.md` and from `k8s-runtime.md` (pod uid
  12345 for Argo inputs, the SeaweedFS empty-folder failure, why thin
  WorkflowTemplates mirrored the Punch job YAMLs, and the rest those
  sources record);
- links to the four archived documents and to the dated spec and plan
  (`docs/superpowers/specs/2026-10-13-punch-k8s-native-design.md`,
  `docs/superpowers/plans/2026-10-13-punch-k8s-native.md`).

### ADR 0005

`docs/adr/0005-retire-kubernetes-runtime.md`, from the template, status
Accepted, half a page: the decision, the surviving GitHub Actions path, the
restore tag, and a link to the archive lessons for Phase 3 service
extraction. Add it to the ADR index.

### Removal

Delete:

- `./k8s`;
- `scripts/pg/k8s.py`, `scripts/pg/k8s_perf.py`, `scripts/pg/argocd.py`;
- `scripts/pg/tests/test_k8s.py`, `test_k8s_cli.py`, `test_k8s_jobs.py`,
  `test_k8s_perf.py`, `test_argocd.py`;
- `infra/k8s/` and `infra/argocd/` (after the README move above).

Edit:

- `scripts/pg/perf.py`: drop `--runtime`, `RUNTIMES`, `split_runtime`, and
  the `k8s_perf` branch; `run()` calls `run_k6` directly.
- `scripts/pg/cli.py`: drop the `k8s:*` and `argocd:up` handlers, their
  registry entries, and the `--runtime k8s` help line.
- `scripts/pg/paths.py`: drop `K8S_DIR`.
- `package.json`: drop `pg:k8s:*` and `pg:argocd:up`.
- `Taskfile.yml`: drop the `k8s:*` and `argocd:up` tasks.
- `.github/workflows/ci.yml`: drop the `k8s-manifests` job (`main` has no
  branch protection, so no required check names it).

### Living documents

Remove every Kubernetes instruction and passing mention from: `CLAUDE.md`,
`README.md`, `docs/README.md`, `docs/architecture/README.md`,
`docs/architecture/containers.md`, `docs/architecture/processes.md`,
`docs/architecture/punch-implementation.md`,
`docs/architecture/orchestrator-python.md`, `docs/cli-reference.md`,
`docs/coverage.md`, `docs/unknowns.md`, `docs/performance/orchestrator.md`,
`docs/project-state/current-system.md`, `docs/reference/build-and-deploy.md`,
`docs/reference/integrations.md`, `docs/reference/configuration.md`,
`docs/reference/data-and-state.md`, `docs/next-steps/README.md`,
`docs/next-steps/load-profiles.md`, `docs/next-steps/perf-run-ux.md`,
`docs/next-steps/hot-status.md`, `tests/performance/k6/README.md`, and the
Kubernetes comments in `apps/visualizer-3d/README.md`,
`apps/visualizer-3d/Dockerfile`, and
`apps/visualizer-3d/nginx/default.conf.template`. Edits are surgical: they
remove Kubernetes content and leave voice and structure alone. `docs/README.md`
gains one row routing to `docs/archive/kubernetes/`.

### Local cluster

The owner's minikube profile `mini-commerce` exists, stopped, and holds the
SeaweedFS data. With the owner's confirmation, `minikube delete -p
mini-commerce` removes it and its kubectl context. No remote cluster or
cloud credential is involved.

## Verification

- `git show archive/kubernetes:<path>` returns a manifest, a script, and a
  test from the tag.
- `pnpm lint`, `pnpm format`, and `pnpm pg:test` pass.
- `./dev help` lists no Kubernetes command; `./dev k8s:up` fails as an
  unknown command; `./dev perf:http-purchase --runtime k8s` fails loudly
  rather than ignoring the flag.
- `./dev perf:forms --write` leaves the perf workflow files unchanged.
- `./dev up` then `./dev smoke` passes.
- This returns no hits:
  `git grep -n -i -E 'k8s|kubernetes|minikube|argo|kubectl|kustomiz|seaweed' -- ':!vendor' ':!pnpm-lock.yaml' ':!docs/archive' ':!docs/superpowers' ':!docs/adr/0005-retire-kubernetes-runtime.md'`.
  Any remaining hit is either removed or justified in the plan.
- Every relative link in the archive and in edited documents resolves.
- After push: CI is green, and one `perf-job` dispatch (`http-purchase`,
  `quick`) on the branch passes, run with the owner's go-ahead.

## Left to the builder

- Commit split and order (suggested: archive moves, then code removal, then
  ADR, then the docs scrub), on a feature branch merged with a merge commit.
- Relative links inside the moved documents: rewrite those that point at
  surviving files so they resolve from the new location; turn links to
  removed files into plain paths at the tag.
- Wording of each living-doc edit.
