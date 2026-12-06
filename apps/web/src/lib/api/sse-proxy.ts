// Streams an upstream Server-Sent Events response to the browser.
//
// The browser stream closes when the upstream stream ends and errors when it
// fails, so an EventSource sees the loss and reconnects. The upstream request
// is aborted when the browser disconnects or cancels the stream, so no
// upstream subscriber outlives its browser.

const EVENT_STREAM_HEADERS = {
  "content-type": "text/event-stream",
  "cache-control": "no-cache, no-transform",
} as const;

export async function proxyEventStream(
  upstreamUrl: string,
  request: Request,
  fetchImpl: typeof fetch = fetch,
): Promise<Response> {
  const upstreamAbort = new AbortController();
  const abortUpstream = () => upstreamAbort.abort();
  if (request.signal.aborted) abortUpstream();
  else request.signal.addEventListener("abort", abortUpstream, { once: true });

  let upstream: Response;
  try {
    upstream = await fetchImpl(upstreamUrl, {
      headers: { accept: "text/event-stream" },
      cache: "no-store",
      signal: upstreamAbort.signal,
    });
  } catch {
    return new Response(null, { status: 503 });
  }

  if (!upstream.ok || upstream.body === null) {
    abortUpstream();
    return new Response(null, { status: 502 });
  }

  const reader = upstream.body.getReader();
  const body = new ReadableStream<Uint8Array>({
    async pull(controller) {
      try {
        const { done, value } = await reader.read();
        if (done) controller.close();
        else controller.enqueue(value);
      } catch (error) {
        controller.error(error);
      }
    },
    cancel() {
      abortUpstream();
    },
  });

  return new Response(body, { headers: EVENT_STREAM_HEADERS });
}
