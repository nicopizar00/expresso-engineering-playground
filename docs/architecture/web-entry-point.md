# Browser entry point and service proxy

> Status: Reviewed against HEAD 800ac16 by a fresh reader.
> Drift anchors: `apps/web/app/page.tsx`, `apps/web/src/components/system/SectionProvider.tsx`, `apps/web/src/components/system/AppShell.tsx`, `apps/web/src/components/visualizer/VisualizerEmbed.tsx`, `apps/web/src/lib/api/expresso-api.ts`, `apps/web/next.config.mjs`, `apps/web/app/api/bff/visualization/events/route.ts`, `apps/web/src/lib/api/sse-proxy.ts`, `apps/web/Dockerfile`, `apps/visualizer-3d/public/index.html`, `apps/visualizer-3d/public/scene.js`, `apps/visualizer-3d/public/transport.js`, `apps/bff/src/core/session/session.service.ts`, `apps/bff/src/core/auth/auth-session.service.ts`, `infra/docker/compose.yaml`.

The browser enters the product through `/`. That page keeps four workspace sections addressable with `?tab=`, while the Next.js server proxies application API, embedded visualizer, and Grafana requests to their services. The standalone visualizer, on its own origin, gets the same `/api/bff` path from its nginx proxy.

## Request topology

```mermaid
flowchart LR
  Browser[Browser]
  Web[Next.js web app]
  BFF[BFF]
  Viz[Visualizer static app]
  Graf[Grafana]
  Browser -->|/ and ?tab=| Web
  Browser -->|/api/bff/*| Web
  Browser -->|/viz/* iframe and assets| Web
  Web -->|rewrite, strips /api/bff| BFF
  Web -->|route handler, /visualization/events stream| BFF
  Web -->|rewrite, strips /viz| Viz
  Browser -->|/grafana/* iframe and health| Web
  Web -->|rewrite, keeps /grafana| Graf
  Browser -.->|Open Standalone link| Viz
  Browser -.->|standalone /api/bff/*| Viz
  Viz -.->|nginx proxy, strips /api/bff| BFF
```

The web server is the browser-facing boundary for `/api/bff` and `/viz` assets. Embedded visualizer data also travels through `/api/bff`, using its own transport independently of the web API client. The standalone link opens the visualizer at its separately configured browser-reachable address.

## Workspace routing

`/` is the only workspace route. `?tab=catalog`, `?tab=orders`, `?tab=health`, and `?tab=load` select Catalog, Orders, Health, and Load tests. Missing or unrecognized values resolve to Catalog. Section changes push a URL into browser history, so refresh, copy, and back or forward navigation preserve the selected section.

The visualizer remains mounted beside the selected section. The homepage iframe loads `/viz/index.html?embed=1`; the embed flag hides the visualizer HUD while leaving its scene behavior active. The path keeps relative scripts and styles under `/viz/`, where the web rewrite can serve them. The Open Standalone link uses the configured standalone URL when present and otherwise opens the iframe URL.

The web app and scene iframe share the browser origin. While loading, the parent sends `expresso:visualizer-ping` every 500 ms. The scene posts `expresso:visualizer-ready` at boot and answers each valid ping with the same message. Each side checks the origin and expected source window. The parent shows **Ready** after a valid reply. [Web embed](../../apps/web/src/components/visualizer/VisualizerEmbed.tsx) · [Scene bridge](../../apps/visualizer-3d/public/scene.js)

The Health and Load tests tabs embed Grafana dashboards through the same-origin proxy. If Grafana is unreachable, the tab shows “Grafana is not reachable. Start the stack with ./dev up, then reload.” and a Retry button. A build with `NEXT_PUBLIC_HIDE_GRAFANA=true` removes both tabs, and their URLs open Catalog. See `apps/web/src/components/sections/GrafanaDashboardSection.tsx`.

## API base selection and rewrites

The API client selects its base at call time. In browser code it uses `/api/bff`, which Next.js rewrites to the BFF with the proxy prefix removed. Server-side code calls the configured internal BFF address directly, with `http://localhost:3001` as its fallback. A non-empty `NEXT_PUBLIC_API_BASE_URL` overrides either choice.

Rewrite destinations are resolved when Next.js loads its configuration. A production standalone build therefore needs `BFF_INTERNAL_URL` and `VISUALIZER_INTERNAL_URL` at build time. The development server reads them when it starts. Compose supplies these values as build arguments for the production image and as runtime environment values for its development stage. Their defaults target local host ports, which supports running the web app outside Docker; Compose uses service addresses for container-to-container traffic.

The browser uses `/viz` for the embedded static app and its relative assets. The rewrite removes the prefix before forwarding to the visualizer service. `NEXT_PUBLIC_VISUALIZER_URL` controls the standalone link; it does not change the iframe proxy destination.

The visualizer transport always calls same-origin `/api/bff`. Under `/viz` the web app answers it with the rewrite and the stream route below. On the standalone page, nginx proxies it to `BFF_INTERNAL_URL` (`apps/visualizer-3d/nginx/default.conf.template`): it re-resolves the BFF host every 10 seconds, passes stream frames through unbuffered, and keeps a quiet stream open for up to an hour. Both modes use SSE with polling as a fallback.

The scene stream, `GET /api/bff/visualization/events`, is the one `/api/bff` path that skips the rewrite: a route handler in `apps/web/app/api/bff/visualization/events/route.ts` answers it, because Next.js serves app routes before `afterFiles` rewrites. The rewrite proxy drops its BFF connection after 30 seconds without data, or when the BFF closes the stream, and leaves the browser response open; an EventSource behind it stops receiving frames and never reports an error. The handler fetches the BFF stream and copies it to the browser, closes the browser stream when the BFF stream ends, errors it when the BFF stream fails, and aborts the BFF request when the browser disconnects. It reads `BFF_INTERNAL_URL` from the server environment, which the production image sets from the same build argument the rewrite uses, with the same `http://localhost:3001` default. An unreachable BFF gets a 503 and a BFF error status gets a 502, so the transport falls back to polling. Node's `fetch` fails a stream that sends nothing for 300 seconds; the transport then reconnects and receives a fresh snapshot. The handler forwards no cookies, since the stream carries no session data. Open follow-ups live in [SSE liveness](../next-steps/sse-liveness.md).

When `BFF_PUBLIC_URL` is set, Next.js answers the stream path with a 307 redirect to that origin before the route handler runs, and the browser streams from the BFF directly. This is for web hosts that end long responses. The BFF's `CORS_ORIGIN` must allow the web origin; when it does not, the transport falls back to polling through `/api/bff`.

Next.js serves `public/` before its rewrites. The Vercel build copies the visualizer files to `apps/web/public/viz`, so `/viz/index.html` and its assets need no visualizer service there. The bare `/viz` path has no file and still needs one.

Next.js forwards `/grafana/:path*` to `${GRAFANA_INTERNAL_URL}/grafana/:path*`. Compose supplies the destination during image build and at runtime. See `apps/web/next.config.mjs` and `apps/web/Dockerfile`.

See [configuration reference](../reference/configuration.md) for the configuration inventory and [HTTP API reference](../reference/http-api.md) for the HTTP contract.

## Session and authentication cookies

Cart sessions use the `sid` cookie, and signed-in accounts use the `auth` cookie. Both are HTTP-only, same-site lax cookies scoped to `/`. The BFF sets `Secure` from the inbound request protocol, so plain HTTP local use does not receive a cookie marked secure solely because the container runs in production mode.

For proxied calls, the browser sends same-origin cookies automatically. Next.js forwards the request cookie to the BFF and returns the BFF response, including `Set-Cookie`, to the browser. The proxy removes the `/api/bff` prefix before the BFF handles the request, so the BFF sees its normal route paths. The root cookie path also covers direct BFF clients that do not use the web proxy.

## Demo mode and service failures

Demo mode switches the web API client from live BFF requests to in-browser mock implementations. `NEXT_PUBLIC_DEMO_MODE=true` enables it at build time, and the user-facing toggle can also enable it through local storage. The toggle cannot disable a build-time setting of `true`.

The Demo Mode banner contains the **Demo scenario** picker with Happy Path, Loading State, Empty State, API Error, Cart Filled, and Checkout Fail. The mobile menu contains the Demo Mode toggle. See `apps/web/src/components/system/DemoScenarioSelect.tsx`.

This bypasses the BFF for the web application's API operations. It does not reconfigure the iframe transport, which continues requesting live scene data through `/api/bff`.

When the web server is unavailable, the browser cannot load the workspace or either same-origin proxy. If the BFF is unavailable or its rewrite target is wrong, live API requests fail; demo mode can continue using mock API data.

The iframe shows an error with a retry action on an iframe error event or after 12 seconds without the scene's ready answer. The Ready badge means the scene's renderer started inside the iframe; it does not show that the scene's data feed is live. The standalone link only helps when its configured address is reachable from the browser.

A failed scene-data connection prevents live updates even when the scene is Ready. On an initial fetch failure the stage stays empty and the scene's status reads `offline`; on later fetch failures the scene keeps what it rendered.
