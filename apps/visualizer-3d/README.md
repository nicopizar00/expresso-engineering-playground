# visualizer-3d

A static Three.js frontend serves the placed-order scene and the catalog
cup showcase. nginx serves both entries directly from `public/`.

## How to run

The visualizer is Docker-first. No host-side `pnpm` is needed.

```bash
# Visualizer only (app stack assumed already running)
./scripts/visualizer-up.sh

# Full stack (app + visualizer)
./scripts/full-up.sh
```

Then open <http://localhost:3002>.

### Stopping

```bash
./scripts/visualizer-down.sh   # visualizer only
./scripts/full-down.sh         # full stack
```

### Pointing at a different BFF

The scene calls same-origin `/api/bff`, and nginx proxies it to
`BFF_INTERNAL_URL`, which the stock nginx entrypoint renders into
`nginx/default.conf.template` at container start. The same image can target
another BFF without a rebuild:

```bash
BFF_INTERNAL_URL=http://host.docker.internal:3001 ./scripts/visualizer-up.sh
```

nginx calls the URL from inside the container, so it must be reachable from
there (`http://bff:3001` in Compose, not `http://localhost:3001`). Give it as
`scheme://host:port` with no path. nginx's resolver ignores search domains, so
the host must be a name nginx can resolve without them.

## How it connects to application data

The visualizer consumes the typed `GET /visualization` on the BFF,
defined in [`apps/bff/src/modules/visualization`](../bff/src/modules/visualization).
The BFF projects its current domain state through a `VisualizationScene`:

```ts
interface VisualizationScene {
  products: SceneProduct[];
  recentOrders: SceneOrder[];
  orderAggregates: OrderAggregates; // counts, temperatureCounts {hot, cold}, olderCount
  cart: SceneCart | null;
  latestActivityAt: number;
}
```

The contract describes domain meaning independently of its visual
representation. The visualizer owns mesh, colour, and layout choices.
[Stack renderer](public/layout/stack-render.js)

The scene uses `recentOrders` to populate the [placed-order stack](../../docs/next-steps/catalog-cup-and-order-stack.md).
If the BFF is unreachable on first load, the stage stays empty and the HUD
reads `offline` until a real snapshot arrives.

### Refresh behavior

The scene connects to `GET /visualization/events` on load. The BFF sends a
full snapshot on connection and coalesces updates after domain mutations.
See [visualization snapshot and live updates](../../docs/architecture/processes.md#visualization-snapshot-and-live-updates).

If SSE is unavailable (unsupported browser, transient BFF error),
`transport.js` falls back to polling `GET /visualization` every 2 s
(`POLL_INTERVAL_MS`) and retries the SSE connection after 5 s
(`SSE_RETRY_MS`). Only one request is in flight at a time (overlapping ticks
are skipped). Both SSE and polling pause while the browser tab is hidden and
resume on focus. The **Reload data** button reconnects SSE (or resets the
poll timer in fallback mode). The status pill shows `live (sse)` when
streaming, `live` when polling succeeds, `polling…` during a poll,
`error · <reason>` on a failed poll (the previous scene stays rendered and
the next poll retries), and `offline` when the first load fails. A poll
still in flight when an SSE snapshot arrives is dropped, so an older
snapshot never replaces a newer one.

### Module layout

`public/` is served verbatim by `nginx:alpine` (no bundler, no Node build
step). ESM modules under `public/` are resolved natively by the browser via
the import maps in `index.html` and `product.html`.
File names carry no content hash, so `nginx/default.conf.template` sends
`Cache-Control: no-cache` for every file: the browser revalidates each module
on load (a 304 when unchanged) and never runs old and new modules together
after a rebuild.

| File                                                      | Owns                                                                                       |
| --------------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| `index.html`, `scene.js`                                  | Order scene entry, Three.js bootstrap, readiness handshake, and frame loop.                |
| `product.html`, `product.js`                              | Standalone catalog showcase, transparent canvas, cup spin, steam, and readiness handshake. |
| `utils.js`                                                | `clamp`.                                                                                   |
| `materials.js`                                            | `ESPRESSO_PALETTE` and `makePsxTexture`.                                                   |
| `geometry/frustum.js`                                     | `buildSquareFrustum` and `buildOpenFrustum`.                                               |
| `objects/room.js`                                         | `ROOM` and `buildRoom`.                                                                    |
| `objects/espresso-cup.js`                                 | `ESPRESSO_CFG`, `buildEspressoGroup`, and `buildEspressoParts`.                            |
| `objects/steam.js`                                        | `STEAM_CFG`, `buildSteamGroup`, and `animateSteam`.                                        |
| `objects/disposal.js`                                     | Canvas-texture-aware `disposeObject` and `clearGroup`. The module has no importers.        |
| [`layout/stack-layout.js`](public/layout/stack-layout.js) | Spiral floor grid and cup slots.                                                           |
| [`layout/stack-render.js`](public/layout/stack-render.js) | Order intake, cup instances, fall animation, and column steam.                             |
| [`layout/stack-camera.js`](public/layout/stack-camera.js) | Room-limited framing and camera glide.                                                     |
| `transport.js`                                            | `API_BASE` and `initTransport`.                                                            |

Adding a new domain asset: see
[`../../docs/visualizer/art-direction.md`](../../docs/visualizer/art-direction.md)
"Adding a new asset".

## Why it does not access the database directly

Three reasons, in priority order:

1. **Ownership boundary.** The BFF owns the domain. The visualizer is a
   presentation layer. A read-only DB connection from a frontend container
   would couple presentation to schema and tie database changes to the renderer.
2. **Testability.** Going through HTTP means contract tests, fixture
   replays, and HTTP-level k6 scenarios all apply identically to the
   visualizer.
3. **Performance governance.** A presentation tier that talks to the DB
   directly hides its real cost from observability and from k6 load
   profiles.

## What remains for future iterations

- Optional performance or operational overlays, provided through an
  explicitly owned BFF contract rather than direct data-store access.
- Optional richer geometry (still primitives).
- A small legend / inspector panel.
- A read-heavy k6 load / stress profile for `/visualization`. The
  `http-purchase` job already hits the endpoint (its
  `visualization 200` check).

## Design tooling boundary

A separate design track may use [v0.app](https://v0.app) to
explore the visual design, layout, interaction concepts, control panels,
legends, and UI polish. The current web app already embeds the standalone
visualizer through `/visualizer`; the runtime boundary remains unchanged.

> Future v0.app track: use v0.app only for visual exploration, interaction
> ideas, UI layout, control panels, legends, and design language. Do not
> use v0.app output as the source of truth for architecture, data
> contracts, Docker setup, performance strategy, or service ownership.

Anything generated through v0.app must be adapted into this module by
hand and must continue to satisfy the constraints in this README (no
heavy engines, no DB access, DTO-driven, Docker-first).
