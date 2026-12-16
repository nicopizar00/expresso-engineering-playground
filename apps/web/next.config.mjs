/** @type {import('next').NextConfig} */

// The web app is the single browser-facing entry point. The browser only ever
// talks to this app (same origin); the Next.js server proxies to the other
// container services over the internal Docker network. The BFF, visualizer,
// and Grafana share the web origin. Grafana serves under /grafana/.
//
// Rewrite destinations are resolved when the config loads (build time for the
// standalone production server, server start for `next dev`). The defaults
// target host ports so `pnpm pg:dev:host` works without Docker; compose sets
// the in-container service names (see infra/docker/compose.yaml).
const BFF_INTERNAL_URL = (
  process.env.BFF_INTERNAL_URL || "http://localhost:3001"
).replace(/\/$/, "");

// The BFF's own public origin, set only where a web function cannot hold a
// stream open (Vercel ends them). The browser then streams from the BFF
// directly, so the BFF's CORS_ORIGIN must allow the web origin.
const BFF_PUBLIC_URL = (process.env.BFF_PUBLIC_URL || "").replace(/\/$/, "");

const VISUALIZER_INTERNAL_URL = (
  process.env.VISUALIZER_INTERNAL_URL || "http://localhost:3002"
).replace(/\/$/, "");

const GRAFANA_INTERNAL_URL = (
  process.env.GRAFANA_INTERNAL_URL || "http://localhost:3030"
).replace(/\/+$/, "");

const nextConfig = {
  output: "standalone",
  // Redirects run before route handlers, so this one takes over from
  // app/api/bff/visualization/events.
  async redirects() {
    if (!BFF_PUBLIC_URL) return [];
    return [
      {
        source: "/api/bff/visualization/events",
        destination: `${BFF_PUBLIC_URL}/visualization/events`,
        permanent: false,
      },
    ];
  },
  async rewrites() {
    return [
      // Browser -> /api/bff/* (same origin) -> internal BFF container.
      {
        source: "/api/bff/:path*",
        destination: `${BFF_INTERNAL_URL}/:path*`,
      },
      // Browser -> /viz (and assets) -> internal visualizer container. The
      // visualizer uses relative asset paths, so serving it under /viz/ keeps
      // scene.js and style.css resolving through this proxy. Its data calls
      // go to same-origin /api/bff: the rewrite above, and the stream route
      // (app/api/bff/visualization/events) for SSE.
      {
        source: "/viz",
        destination: `${VISUALIZER_INTERNAL_URL}/`,
      },
      {
        source: "/viz/:path*",
        destination: `${VISUALIZER_INTERNAL_URL}/:path*`,
      },
      {
        source: "/grafana/:path*",
        destination: `${GRAFANA_INTERNAL_URL}/grafana/:path*`,
      },
    ];
  },
};

export default nextConfig;
