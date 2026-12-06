import { proxyEventStream } from "@/lib/api/sse-proxy";

// The scene's live stream is served here instead of through the /api/bff
// rewrite in next.config.mjs. The rewrite proxy drops its BFF connection after
// 30 s without data, or when the BFF closes the stream, and leaves the browser
// response open, so the scene's EventSource never errors and never
// reconnects. This route ends the browser stream when the BFF stream ends.
// TODO(next-steps/sse-liveness): remove once the rewrite proxy ends the
// browser response itself.

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// Same default as the /api/bff rewrite in next.config.mjs.
const BFF_INTERNAL_URL = (
  process.env.BFF_INTERNAL_URL || "http://localhost:3001"
).replace(/\/$/, "");

export function GET(request: Request): Promise<Response> {
  return proxyEventStream(`${BFF_INTERNAL_URL}/visualization/events`, request);
}
