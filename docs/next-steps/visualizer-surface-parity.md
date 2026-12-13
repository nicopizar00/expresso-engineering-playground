# Visualizer surface parity

The embedded room at `/viz/index.html?embed=1` and the standalone room on
port 3002 run the same scene modules from the same nginx service. Given
the same snapshot history and baseline, both build the same placed-order
stack. The viewport can change camera framing. Embed mode hides the HUD
through CSS. [Scene entry](../../apps/visualizer-3d/public/index.html) ·
[Scene styles](../../apps/visualizer-3d/public/style.css)

## Served files and data

- The [web proxy](../architecture/web-entry-point.md) describes how each
  surface reaches the BFF at same-origin `/api/bff`. The embed uses a Next.js
  stream route and polling rewrite. The standalone page uses nginx for both.
- `./dev dev` syncs source into running containers. The Compose watch
  paths are relative to the Compose file. A change to the Next.js rewrites
  restarts the web container. [Compose watch rules](../../infra/docker/compose.dev.yaml)
- `./dev up` uses the `mini-commerce.source-revision` image label to decide
  which images need rebuilding. `./dev status` compares the image labels
  with the working tree. [Revision logic](../../scripts/pg/revision.py)
- `./dev smoke` checks that the files in `apps/visualizer-3d/public` match
  those served by each running surface and carry `Cache-Control: no-cache`.
  [Static file checks](../../scripts/pg/smoke.py)

## Live verification

Run `pnpm --filter @mini-commerce/e2e test:e2e:parity` against a quiet
running stack. The test reads stack records through the Three.js devtools
hook and compares both surfaces at baseline, with a drink in the cart, and
after the placed order lands. It requires the final status to be
`live (sse)`. [Parity test](../../tests/e2e/tests/visualizer-surface-parity.spec.ts)

The live test runs separately from the default browser suite. Other traffic
can change the snapshot history during the test. The proxied and direct
streams can fail independently. [SSE liveness](sse-liveness.md)
