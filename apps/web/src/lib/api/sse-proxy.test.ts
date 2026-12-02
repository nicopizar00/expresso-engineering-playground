import { describe, expect, it } from "vitest";
import { proxyEventStream } from "./sse-proxy";

const UPSTREAM = "http://bff.test/visualization/events";
const FRAME = 'data: {"a":1}\n\n';

function controllableUpstream() {
  let controller!: ReadableStreamDefaultController<Uint8Array>;
  const body = new ReadableStream<Uint8Array>({
    start(c) {
      controller = c;
    },
  });
  return { body, controller };
}

function fakeFetch(outcome: Response | Error) {
  const calls: { url: string; init: RequestInit }[] = [];
  const impl = (async (url: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(url), init: init ?? {} });
    if (outcome instanceof Error) throw outcome;
    return outcome;
  }) as typeof fetch;
  return { impl, calls };
}

function onlyCall(calls: { url: string; init: RequestInit }[]) {
  expect(calls).toHaveLength(1);
  return calls[0]!;
}

function browserRequest() {
  const browser = new AbortController();
  const request = new Request("http://web.test/api/bff/visualization/events", {
    signal: browser.signal,
  });
  return { request, browser };
}

async function proxyOpenStream() {
  const upstream = controllableUpstream();
  const { impl, calls } = fakeFetch(
    new Response(upstream.body, { status: 200 }),
  );
  const { request, browser } = browserRequest();
  const response = await proxyEventStream(UPSTREAM, request, impl);
  return { response, upstream, calls, browser };
}

describe("proxyEventStream", () => {
  it("passes upstream bytes through unchanged", async () => {
    const { response, upstream } = await proxyOpenStream();
    upstream.controller.enqueue(new TextEncoder().encode(FRAME));
    upstream.controller.close();

    expect(await response.text()).toBe(FRAME);
  });

  it("closes the browser stream when the upstream stream ends", async () => {
    const { response, upstream } = await proxyOpenStream();
    upstream.controller.close();

    await expect(response.body!.getReader().read()).resolves.toEqual({
      done: true,
      value: undefined,
    });
  });

  it("errors the browser stream when the upstream stream fails", async () => {
    const { response, upstream } = await proxyOpenStream();
    upstream.controller.error(new Error("socket hang up"));

    await expect(response.body!.getReader().read()).rejects.toThrow(
      "socket hang up",
    );
  });

  it("aborts the upstream fetch when the browser disconnects", async () => {
    const { calls, browser } = await proxyOpenStream();
    const upstreamSignal = onlyCall(calls).init.signal!;
    expect(upstreamSignal.aborted).toBe(false);

    browser.abort();

    expect(upstreamSignal.aborted).toBe(true);
  });

  it("aborts the upstream fetch when the browser stream is cancelled", async () => {
    const { response, calls } = await proxyOpenStream();

    await response.body!.cancel();

    expect(onlyCall(calls).init.signal!.aborted).toBe(true);
  });

  it("does not keep the upstream open for a browser that already left", async () => {
    const upstream = controllableUpstream();
    const { impl, calls } = fakeFetch(
      new Response(upstream.body, { status: 200 }),
    );
    const { request, browser } = browserRequest();
    browser.abort();

    await proxyEventStream(UPSTREAM, request, impl);

    expect(onlyCall(calls).init.signal!.aborted).toBe(true);
  });

  it("answers 503 when the upstream is unreachable", async () => {
    const { impl } = fakeFetch(new TypeError("fetch failed"));

    const response = await proxyEventStream(
      UPSTREAM,
      browserRequest().request,
      impl,
    );

    expect(response.status).toBe(503);
  });

  it("answers 502 when the upstream answers an error status", async () => {
    const { impl } = fakeFetch(new Response("boom", { status: 500 }));

    const response = await proxyEventStream(
      UPSTREAM,
      browserRequest().request,
      impl,
    );

    expect(response.status).toBe(502);
  });

  it("sends event-stream headers that forbid caching and transforms", async () => {
    const { response } = await proxyOpenStream();

    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("text/event-stream");
    expect(response.headers.get("cache-control")).toBe(
      "no-cache, no-transform",
    );
  });

  it("requests the upstream as an uncached event stream", async () => {
    const { calls } = await proxyOpenStream();

    expect(onlyCall(calls).url).toBe(UPSTREAM);
    expect(onlyCall(calls).init.cache).toBe("no-store");
    expect(new Headers(onlyCall(calls).init.headers).get("accept")).toBe(
      "text/event-stream",
    );
  });
});
