# Kubernetes archive

Kubernetes was retired from this repository on 2026-12-12 to keep one
on-demand path; nothing else used the cluster
([ADR 0005](../../adr/0005-retire-kubernetes-runtime.md)). GitHub Actions is
the only on-demand CI/CD path: the `perf-job` and `perf-workflow` forms run
Punch against the Compose stack on the runner
([orchestrator](../../performance/orchestrator.md#github-actions-perf-job-and-perf-workflow)).
This directory keeps what the Kubernetes work taught; the code is at tag
`archive/kubernetes`.

## What existed

- **Minikube app stack.** `./dev k8s:up` deployed the Compose `core`, `web`,
  and `viz` services (`postgres`, `bff`, `otel-collector`, `web`,
  `visualizer-3d`) to a local minikube profile `mini-commerce`, with images
  built straight into the cluster's Docker daemon.
- **Punch on Argo Workflows.** `./dev k8s:perf:up` installed Argo
  Workflows, SeaweedFS as a local S3 stand-in (bucket `punch-artifacts`), and
  the minikube registry addon as a local ECR stand-in.
  `./dev perf:<id> --runtime k8s` ran a Punch job as an Argo Workflow.
- **Argo CD.** `./dev argocd:up` installed Argo CD and synced the perf
  platform and the app from GitHub, with a PostSync smoke.
- **`./k8s`.** A bash and kubectl front end for all of the above, with no
  Python, plus a one-command POC check (`./k8s verify`).

## Terms

- **Punch:** this repository's k6 job engine, vendored as the `vendor/punch`
  submodule. Its own generic Kubernetes template stays in Punch.
- **Argo Workflows:** runs container workflows on Kubernetes; each Punch job
  ran as one workflow pod.
- **Argo CD:** keeps cluster state in sync with manifests in git.

## Restore a file

The tag `archive/kubernetes` points at commit
`dccec918677500ea999ab2901aeec66c3f9538ff`, the last commit with the code.

```bash
git show archive/kubernetes:infra/k8s/kustomization.yaml
git ls-tree -r --name-only archive/kubernetes -- k8s infra/k8s infra/argocd scripts/pg
```

## Lessons that survive

Each lesson names the archived section it comes from.

- **Argo inputs need the image's user.** Argo's init container writes
  inputs as the pod user, so pods had to run as the k6 image
  user (uid 12345) or `/scripts/data` was unreadable.
  ([punch-k8s.md, Found during acceptance](punch-k8s.md#found-during-acceptance))
- **Empty S3 prefixes break optional directory inputs.** SeaweedFS keeps an
  empty `datasets/` folder after its objects are deleted, and Argo then
  fails an optional directory input. The template loaded the one required
  dataset as a single file instead, which capped a job at one required
  dataset. ([punch-k8s.md, Found during acceptance](punch-k8s.md#found-during-acceptance))
- **Full Argo CRDs can starve a small cluster.** Argo Workflows'
  full-validation CRDs (about 12 MB) pushed kube-apiserver and Argo CD's
  application controller into OOM churn on the 4.5 GB cluster; the minimal
  CRDs fixed it. ([punch-k8s.md, Found during acceptance](punch-k8s.md#found-during-acceptance))
- **Argo's CRDs need server-side apply.** They exceed the client-side
  annotation limit, and custom resources applied in the same pass race their
  CRDs, so the apply waited for the CRDs to be established and ran again.
  (`k8s` and `scripts/pg/k8s.py` at the tag;
  [k8s-runtime.md, Doing it with kubectl only](k8s-runtime.md#doing-it-with-kubectl-only))
- **Thin templates must mirror the job YAMLs.** The cluster never read
  Punch's job YAML; each of the nine thin WorkflowTemplates restated its
  job's facts and referenced Punch's generic `punch-k6-run`, and a drift
  test kept the two equal. ([k8s-runtime.md, How it works](k8s-runtime.md#how-it-works))
- **Memory is the binding limit.** The stack plus the perf platform needed a
  4.5 GB cluster and Docker Desktop with at least 6 GB; below that, API
  timeouts, controller restarts, and evictions followed.
  ([k8s-runtime.md, Troubleshooting](k8s-runtime.md#troubleshooting))
- **Argo CD shows misleading sync states.** An Application that tracks a
  deleted branch shows `Unknown` sync, and the `postgres` StatefulSet showed
  OutOfSync while Healthy because the server fills in fields the manifest
  leaves out. ([k8s-runtime.md, Troubleshooting](k8s-runtime.md#troubleshooting))
- **nginx inside a pod ignores search domains.** The visualizer's proxy
  needed the BFF Service's full name (`bff.<namespace>.svc.cluster.local`),
  not the short name. (`infra/k8s/visualizer-3d.yaml` at the tag)
- **What a production port still needed.** Commit-tagged images instead of
  `:local`, a real bucket with lifecycle rules, Argo templates that take
  inputs as step parameters so a Punch workflow can run as one Argo DAG,
  and CPU and memory limits for k6 pods.
  ([punch-k8s.md, Follow-ups](punch-k8s.md#follow-ups))

## Documents

| Document                                                                    | What it holds                                                             |
| --------------------------------------------------------------------------- | ------------------------------------------------------------------------- |
| [k8s-runtime.md](k8s-runtime.md)                                            | Step-by-step guide to Punch on Kubernetes, how it worked, troubleshooting |
| [minikube-runbook.md](minikube-runbook.md)                                  | Plain minikube and kubectl steps to run and watch the app stack           |
| [infra-k8s.md](infra-k8s.md)                                                | What each app manifest held                                               |
| [punch-k8s.md](punch-k8s.md)                                                | POC status, what was verified, what acceptance found, open follow-ups     |
| [POC design](../../superpowers/specs/2026-10-13-punch-k8s-native-design.md) | The design the POC implemented                                            |
| [POC plan](../../superpowers/plans/2026-10-13-punch-k8s-native.md)          | The implementation plan                                                   |
