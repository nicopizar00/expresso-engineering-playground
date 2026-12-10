// Resolves the BFF base URL so the same scene works in both access modes:
//   • Direct  (http://localhost:3002) : window.__VIZ_CONFIG__ shim or port fallback
//   • Proxied (/viz/*)               : same-origin /api/bff rewrite
const API_BASE = (() => {
  if (typeof window === "undefined") return "http://localhost:3001";
  if (window.location.pathname.startsWith("/viz")) return "/api/bff";
  return window.__VIZ_CONFIG__?.apiBaseUrl || "http://localhost:3001";
})();

const POLL_INTERVAL_MS = 2000;
const SSE_RETRY_MS     = 5000;

// =============================================================================
// initTransport — SSE primary, polling fallback.
//
// Status strings written to statusEl (contract documented in index.html):
//   • "live (sse)"        — an SSE snapshot rendered
//   • "live"              — a polled snapshot rendered
//   • "polling…"          — a poll is in flight
//   • "error · <message>" — a failed poll after a snapshot rendered (the scene
//                           keeps it and retries)
//   • "offline"           — no snapshot has rendered yet and the poll failed
//
// Once an SSE snapshot has arrived, a poll response that was already in
// flight is dropped: it is older and would overwrite product data and
// cooling deadlines.
//
// State is encapsulated in this factory closure; nothing leaks to module scope.
// =============================================================================
export function initTransport({ onScene, statusEl }) {
  let inflight       = false;
  let pollHandle     = null;
  let sseSource      = null;
  let sseRetryHandle = null;
  let rendered       = false;
  let sseSnapshots   = 0; // valid SSE snapshots received so far

  function setStatus(text) {
    if (statusEl) statusEl.textContent = text;
  }

  function render(sceneData, status) {
    onScene(sceneData);
    rendered = true;
    setStatus(status);
  }

  // The fields the scene reads must have their shape; anything else is
  // malformed and never rendered.
  function isSnapshot(body) {
    return Boolean(body) && typeof body === "object" &&
      typeof body.scene === "object" && body.scene !== null &&
      Array.isArray(body.scene.products) && Array.isArray(body.scene.recentOrders);
  }

  async function fetchPayload() {
    const res  = await fetch(`${API_BASE}/visualization`, { headers: { accept: "application/json" } });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const body = await res.json();
    if (!isSnapshot(body)) throw new Error("malformed response");
    return body;
  }

  async function loadAndRender() {
    if (inflight) return;
    inflight = true;
    setStatus("polling…");
    const sseSnapshotsAtStart = sseSnapshots;
    try {
      const payload = await fetchPayload();
      if (sseSnapshots !== sseSnapshotsAtStart) return; // the stream took over
      render(payload.scene, "live");
    } catch (err) {
      if (sseSnapshots !== sseSnapshotsAtStart) return;
      setStatus(rendered ? `error · ${err.message}` : "offline");
    } finally {
      inflight = false;
    }
  }

  function startPolling() {
    stopPolling();
    void loadAndRender();
    pollHandle = setInterval(() => void loadAndRender(), POLL_INTERVAL_MS);
  }

  function stopPolling() {
    if (pollHandle !== null) { clearInterval(pollHandle); pollHandle = null; }
  }

  function connect() {
    if (typeof EventSource === "undefined") { startPolling(); return; }

    if (sseSource) { sseSource.close(); sseSource = null; }
    clearTimeout(sseRetryHandle);
    sseRetryHandle = null;

    sseSource = new EventSource(`${API_BASE}/visualization/events`);

    sseSource.addEventListener("open", () => {
      stopPolling();
      clearTimeout(sseRetryHandle);
      sseRetryHandle = null;
    });

    sseSource.addEventListener("message", (event) => {
      let body = null;
      try {
        body = JSON.parse(event.data);
      } catch {
        body = null;
      }
      if (!isSnapshot(body)) {
        void loadAndRender();
        return;
      }
      sseSnapshots += 1;
      render(body.scene, "live (sse)");
    });

    // Fires only when a hop ends the connection. A stream that stays open
    // without frames is not detected; the web app's stream route ends its
    // side when the BFF stream ends.
    // TODO(next-steps/sse-liveness): reconnect after a heartbeat gap.
    sseSource.addEventListener("error", () => {
      if (sseSource) { sseSource.close(); sseSource = null; }
      startPolling();
      sseRetryHandle = setTimeout(() => connect(), SSE_RETRY_MS);
    });
  }

  function pauseForHidden() {
    stopPolling();
    if (sseSource) { sseSource.close(); sseSource = null; }
    clearTimeout(sseRetryHandle);
    sseRetryHandle = null;
  }

  return { connect, pauseForHidden };
}
