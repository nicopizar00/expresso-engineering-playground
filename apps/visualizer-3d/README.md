# visualizer-3d

A controlled, lightweight 3D visualization module for the mini-commerce
engineering playground. First iteration — Hello Room.

## What this is

A standalone static frontend that renders a minimal Three.js scene and
consumes domain-shaped data through the BFF's HTTP contract. Products,
persisted orders, and the current in-memory cart are already projected into
the scene; the visualizer never touches the database directly.

## What this is NOT (current iteration)

- A polished 3D UI or production-grade dashboard.
- A Babylon.js / game-engine / physics-engine experiment.
- A consumer of textures, model loaders, or shader pipelines.
- A workspace package — there is no `package.json` and no Node build step.
  The deployable is just `public/` served by `nginx:alpine`.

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

The contract carries **meaning**, not representation. Mesh, colour, and
layout choices are owned by the visualizer (`layout/render.js`,
`layout/rain-render.js`). If the BFF is unreachable on first load, the stage
stays empty and the HUD reads `offline` until a real snapshot arrives.

### Refresh behavior

The scene connects to `GET /visualization/events` (SSE) on load, so a
mutation in the web app or via curl — add to cart, place an order, manage an
order — appears in 3D in tens of milliseconds, without clicking **Reload
data** and without the 2 s poll delay. The BFF pushes a full snapshot
immediately on connection and again after each domain mutation.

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
the importmap in `index.html`.
File names carry no content hash, so `nginx/default.conf.template` sends
`Cache-Control: no-cache` for every file: the browser revalidates each module
on load (a 304 when unchanged) and never runs old and new modules together
after a rebuild.

| File                      | Owns                                                                                                                                                                                                                                                                                                  |
| ------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `scene.js`                | Entry shim: DOM + Three.js bootstrap, the message bridge (selection in; ping answered with ready), and the frame loop.                                                                                                                                                                                |
| `utils.js`                | `clamp`.                                                                                                                                                                                                                                                                                              |
| `materials.js`            | `ESPRESSO_PALETTE`, `makePsxTexture`.                                                                                                                                                                                                                                                                 |
| `geometry/frustum.js`     | `buildSquareFrustum`, `buildOpenFrustum` (the Standard-tier building blocks).                                                                                                                                                                                                                         |
| `objects/room.js`         | `ROOM`, `buildRoom`.                                                                                                                                                                                                                                                                                  |
| `objects/espresso-cup.js` | `ESPRESSO_CFG` (DEV ENTRY POINT) + `buildEspressoGroup`.                                                                                                                                                                                                                                              |
| `objects/steam.js`        | `STEAM_CFG`, `buildSteamGroup`, `animateSteam` (stepped puffs over a cup rim).                                                                                                                                                                                                                        |
| `objects/disposal.js`     | `disposeObject`, `clearGroup` (canvas-texture-aware).                                                                                                                                                                                                                                                 |
| `layout/render.js`        | `createRenderer({ dataGroup })` → `{ renderScene(scene), setSelection(selection) }`: one still hero cup for the Web App's selected drink, none otherwise; `HERO_SCALE`, `HERO_FLOOR_Y`.                                                                                                               |
| `layout/rain-render.js`   | `createRainRenderer({ rainGroup })` → `{ handleScene(scene), tick(now, wallNow) }`: every placed order's cup falls to a floor spot, steams while the order is hot, and leaves 0.9 s after it cooled ([order temperature](../../docs/next-steps/order-temperature.md#hot-and-cold-cups-in-the-scene)). |
| `transport.js`            | `API_BASE`, `initTransport({...})` → `{ connect, pauseForHidden }`.                                                                                                                                                                                                                                   |

Adding a new domain asset: see
[`../../docs/visualizer/art-direction.md`](../../docs/visualizer/art-direction.md)
"Adding a new asset".

## Why it does not access the database directly

Three reasons, in priority order:

1. **Ownership boundary.** The BFF owns the domain. The visualizer is a
   presentation layer. A read-only DB connection from a frontend container
   would couple presentation to schema and break the eventual Phase 3
   distributed-services move.
2. **Testability.** Going through HTTP means contract tests, fixture
   replays, and HTTP-level k6 scenarios all apply identically to the
   visualizer.
3. **Performance governance.** A presentation tier that talks to the DB
   directly hides its real cost from observability and from k6 load
   profiles.

## What remains for future iterations

- Optional performance or operational overlays, provided through an
  explicitly owned BFF contract rather than direct data-store access.
- Optional richer geometry (still primitives — no model loaders).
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
