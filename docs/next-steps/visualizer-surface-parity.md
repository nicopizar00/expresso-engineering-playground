# Visualizer surface parity

Status: done (2026-12-12). One scene (`apps/visualizer-3d/public`) runs on two surfaces:
the embed at `http://localhost:3000/viz/index.html?embed=1`, an iframe in the
web app's workspace, and the standalone page at `http://localhost:3002`. Both
load their modules from the same nginx container, and both call the BFF at
same-origin `/api/bff`: Next.js proxies it for the embed, nginx for port 3002.
What can still differ is the proxy in front of each surface and a container
started before the last edit; a live browser test compares the rendered
scenes.

Decisions this thread works within:
[`2026-12-10-visualizer-simplification-design.md`](../superpowers/specs/2026-12-10-visualizer-simplification-design.md#architecture-verdict)
keeps nginx on port 3002, the iframe embed, and `postMessage` for the
selection and the readiness handshake; it keeps the selection as web app
state and rejects moving Three.js into the Next.js app.
[CUP-005](../specs/synchronized-single-cup-order-visualizer-and-live-rain.md#cup-005-foreground-hero-behavior)
gives the hero cup to the embedded scene only.

## What shipped

- `./dev dev` syncs edits into the running bff, web, and visualizer
  containers. The watch paths in `infra/docker/compose.dev.yaml` start with
  `../../apps/`, because Compose resolves a watch path against the compose
  file's directory (`infra/docker`), and `docker compose watch` (Compose
  5.6.0) starts without a warning when that path does not exist and then
  syncs nothing. The web rules include `apps/web/src`, where the iframe
  wrapper and the message constants live, and restart the container when
  `apps/web/next.config.mjs` changes, because `next dev` reads its `/viz` and
  `/api/bff` rewrites only at start. `test_every_watch_path_exists` in
  `scripts/pg/tests/test_compose.py` fails on a watch path that does not
  exist.
- `./dev smoke` compares every file in `apps/visualizer-3d/public` with what
  port 3002 serves and, when the web app runs, with what `/viz` serves. Each
  file must match byte for byte and carry `Cache-Control: no-cache`; the
  check skips a surface that is not running. The logic is
  `_scene_file_mismatches` in `scripts/pg/smoke.py`, tested in
  `scripts/pg/tests/test_smoke_scene_files.py`.
- Both surfaces take one data path. `transport.js` always calls `/api/bff`;
  on port 3002, nginx proxies it to `BFF_INTERNAL_URL`
  (`apps/visualizer-3d/nginx/default.conf.template`). nginx re-resolves the
  BFF host every 10 s, so a BFF container recreated on a new IP answered
  through it within 2 s without a restart; it streams frames unbuffered and
  keeps a quiet stream open for up to an hour. The browser code has no
  configuration: `config.js`, `docker-entrypoint.sh`, and `VIZ_API_BASE_URL`
  are gone. `./dev smoke` reads an SSE frame through nginx;
  `scripts/pg/tests/test_visualizer_data_path.py` pins the nginx and image
  settings.
- `./dev up` rebuilds an app image only when its source changed. The bff,
  web, and visualizer images carry the label `mini-commerce.source-revision`,
  a hash of the files their Dockerfile copies as Docker sends them
  (`scripts/pg/revision.py`): the build context's `.dockerignore` decides,
  matched the way Docker matches it, the `.dockerignore` itself counts, and
  so do uncommitted edits. `./dev up` hashes once, builds each image whose
  label differs from that hash, and labels the build with the same hash; a
  second `./dev up` with no edits rebuilt and recreated nothing. Host caches
  (`*.tsbuildinfo`, `.DS_Store`) are excluded from both build contexts, so a
  local typecheck does not trigger a rebuild. `./dev status` reports, for
  each running app container, whether it was built from the working tree.
  `scripts/pg/tests/test_revision.py` fails when a Dockerfile copies a file
  the hash does not cover. `up --build` would have been simpler but costly:
  even a fully cached build gives the image a new ID (its attestation
  manifest changes), so Compose would recreate every app container on every
  run.
- A browser test compares the two surfaces live.
  `tests/e2e/tests/visualizer-surface-parity.spec.ts` opens port 3002 and
  the web app's embed against the running stack, with no route mocks, and
  reads each scene through `window.__THREE_DEVTOOLS__`, where three.js
  announces every `Scene` it constructs; the served files stay unchanged. It
  compares the rain cups, the hero count, and the status line: equal before
  the order, a hero in the embed only while the cart holds the cup, and
  equal again once the placed order's cup has landed on both. This covers
  the CUP-004 acceptance criterion "the same unchanged snapshot yields the
  same scene on all surfaces" for those three, and it requires both surfaces
  on the stream (`live (sse)`) at the end. It runs alone and only when asked,
  `pnpm --filter @mini-commerce/e2e test:e2e:parity`; the default run leaves
  it out, because the other specs place real orders. The spec passed against
  the suite's `next dev` server and against the web container; with the
  embed held on one frozen snapshot it failed, its diff showing the cup
  missing from the embed, and with both streams cut it failed on the status.
  `apps/web/src/lib/visualizer/bridge.test.ts` checks that `scene.js`
  handles and sends exactly the message names that `bridge.ts` exports.

Watch paths that synced nothing likely contributed to `8f88fa2`, where the
container kept serving scene files that were no longer on disk. This is an
inference: the commit does not record how the container got those files.

## How the two surfaces differ

The web app's `/viz` rewrite (`apps/web/next.config.mjs`) proxies to the same
`visualizer-3d` container that publishes port 3002. On a live stack at
`773ec61`, `index.html`, `scene.js`, `transport.js`, `layout/render.js`,
`objects/espresso-cup.js`, and `style.css` were byte-identical across the
repository, port 3002, and `/viz`, and both URLs sent
`Cache-Control: no-cache`.

What differs is what the host page gives the scene:

| Input           | Embed (`:3000/viz`)                                              | Standalone (`:3002`)                                         | Intended      | Source                                                                                                      |
| --------------- | ---------------------------------------------------------------- | ------------------------------------------------------------ | ------------- | ----------------------------------------------------------------------------------------------------------- |
| Data path       | `/api/bff`: the Next rewrite for polls, the stream route for SSE | `/api/bff`: the nginx proxy for both                         | Same path     | `apps/visualizer-3d/public/transport.js:4`                                                                  |
| Hero cup        | The visitor's cart, posted by `VisualizerEmbed.tsx`              | None: no parent window, and the BFF sends `scene.cart: null` | Yes (CUP-005) | `apps/visualizer-3d/public/scene.js:101`, `apps/bff/src/modules/visualization/visualization.service.ts:111` |
| HUD             | Hidden by `?embed=1`                                             | Shown                                                        | Yes           | `apps/visualizer-3d/public/index.html:30`                                                                   |
| Size and layout | The web app's stage CSS                                          | The browser window                                           | Yes           | `apps/web/src/components/visualizer/VisualizerEmbed.tsx`                                                    |

## Why changes appeared on one surface only

The git history has 12 changes that showed up on one surface and not the
other. None of them required patching two copies of the renderer; each traces
to one of five mechanisms.

| Mechanism                               | Count | Evidence                                                                                                                                                         | Status on main                                                     |
| --------------------------------------- | ----- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------ |
| Bugs in the web app's iframe wrapper    | 5     | `afd8bf0` trailing-slash redirect, `2dbb600` iframe remount, `1b8f9fa` overflow, `3046d38` and `f865405` 120 px stage, `2a46cb2` and `a136419` missed load event | Fixed or retired                                                   |
| Scene behavior that depends on the host | 3     | `47ecbe3` HUD, `8f88fa2` and `47b826f` hero, `f5b236a` early falling cups                                                                                        | HUD and hero remain by design; the early falling cups were removed |
| Two data paths                          | 2     | `2dbb600` embed data still aimed at the host BFF; `15cc3ba` the rewrite left the embed's stream open and silent while the standalone page kept rendering orders  | Fixed: both surfaces call `/api/bff`                               |
| Browser cache                           | 1     | `0da990d` heuristic caching ran an old `scene.js` after a rebuild                                                                                                | Fixed by `nginx/default.conf.template`                             |
| Running container behind the source     | 1     | `8f88fa2` the container served a prototype that was never committed                                                                                              | `./dev up` rebuilds a stale image; `./dev status` reports one      |

## Gaps that remain

**A running container can lag the source.** `./dev up` rebuilds stale
images and `./dev dev` syncs edits while it runs, but an edit made after
`./dev up` without `./dev dev` reaches no container until the next
`./dev up`. `./dev status` reports that container, and `./dev smoke` fails
on stale scene files. Only `./dev` sets the labels: an image built by a
plain `docker compose` command is labelled `unknown`, which the next
`./dev up` rebuilds. A browser that cached `index.html` before `0da990d`
added `no-cache` can keep that copy until its heuristic freshness runs out;
on a live check the embed's cached copy still requested the removed
`config.js` (a harmless 404) while its modules revalidated.

**The two proxies still differ.** The embed's stream crosses the Next.js
route handler and its polls cross the rewrite proxy; the standalone page's
requests cross nginx. The scene code is the same on both, but a proxy fault
such as the one `15cc3ba` fixed still shows on one surface only. `./dev
smoke` reads a frame through nginx only; the live spec crosses both proxies,
so such a fault fails it when it runs.

**The surface comparison runs only locally, on request.** The live spec
needs a running stack and is not in CI: the `e2e-smoke` job only echoes a
TODO (`.github/workflows/ci.yml:205`). It also needs a quiet stack, because
an order placed by someone else while it runs can reach one surface before
the other; the default e2e run leaves it out for that reason, and a load
test beside it can still fail it. The other visualizer specs replace `**/viz/**` and `**/api/bff/**`
with repository files and fixtures; they test scene behavior, not the
surfaces.

## Parity rule

The host page decides how the scene looks (HUD, size) and, in the embed only,
the selection that CUP-005 turns into the hero cup. For the same snapshot,
everything else is identical on both surfaces: the module files, the data
path, and the rendered scene. Any new behavior that depends on the host needs
a spec change first.

## Plan

1. **Keep the running code current and check it.** Done: see
   [What shipped](#what-shipped).
2. **One data path.** Done: see [What shipped](#what-shipped).
3. **Record the revision.** Done: see [What shipped](#what-shipped). The
   scene's ready message does not carry the revision. With `./dev up`
   rebuilding stale images, both ends of the `postMessage` exchange start
   from the working tree; `./dev smoke` already compares the scene files
   that both surfaces serve; and an id baked into the image would misreport
   under `./dev dev`, which syncs files without rebuilding.
4. **Test both surfaces live.** Done: see [What shipped](#what-shipped).
   The spec reads the scene through three.js's devtools hook rather than an
   inspection hook appended to `scene.js`, so no route touches the files
   under test.

## Not planned

- **A hero cup from the BFF.** Showing the visitor's cup on port 3002 needs a
  session-scoped selection in the BFF, which the 2026-12-10 decision retired.
  Revisiting it takes a new dated spec that supersedes that decision; the
  trigger would be a need for the hero outside the web app, or Phase 3
  moving the cart into its own service.
- **Retiring port 3002 or serving the scene from Next.js.** The 2026-12-10
  spec weighed and rejected the move into Next.js; step 2 lowers what port
  3002 costs to keep.
- **A stream heartbeat and watchdog.** Owned by [SSE liveness](sse-liveness.md).
