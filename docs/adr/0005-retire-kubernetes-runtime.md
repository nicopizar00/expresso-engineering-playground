# 0005. Retire the Kubernetes runtime

- **Status:** Accepted
- **Date:** 2026-12-12
- **Deciders:** Repository owner
- **Supersedes:** _(none)_
- **Superseded by:** _(none)_

## Context

The repository ran two paths for on-demand execution. GitHub Actions runs
Punch jobs and Punch workflows through the `perf-job` and `perf-workflow`
forms, which start the Compose stack on the runner and need no cluster.
Beside it sat a Kubernetes proof of concept: the app on a local minikube
profile, Punch jobs on Argo Workflows with SeaweedFS and the registry addon
as S3 and ECR stand-ins, Argo CD syncing both from GitHub, and a bash front
end. The owner chose to simplify on-demand execution to GitHub Actions only.

## Decision

Remove all Kubernetes from this repository: commands, scripts, manifests,
tests, and the manifest validation job. Keep its documents in
[`docs/archive/kubernetes/`](../archive/kubernetes/README.md), and keep the
code restorable from the annotated tag `archive/kubernetes`. Punch's own
Kubernetes runtime in `vendor/punch` is out of scope and stays in Punch.

## Consequences

- One on-demand path: `perf-job` and `perf-workflow` in GitHub Actions.
- Fewer commands, fewer orchestrator modules and tests, one CI job less, and
  no local cluster to keep healthy.
- Work that needs a cluster later, such as Phase 3 service extraction,
  starts from the archive's
  [lessons that survive](../archive/kubernetes/README.md#lessons-that-survive)
  and the tag, not from live manifests.
- Harder: a restore from the tag must be reconciled with the
  `punch-k6-run` contract Punch has by then, and the tagged manifests are no
  longer validated by any CI job.

## Alternatives considered

- **Remove only Argo CD and Argo Workflows, keep the minikube app stack.**
  Rejected: it keeps the bash front end, cluster sizing, and manifest
  validation for a stack nothing else uses.
- **Copy manifests and scripts into the archive.** Rejected: git history
  holds them, and unvalidated copies would go stale and keep matching
  searches.
- **Record only the commit SHA, without a tag.** Rejected: a named, pushed
  tag is discoverable with `git tag -l` and keeps the commit reachable.
