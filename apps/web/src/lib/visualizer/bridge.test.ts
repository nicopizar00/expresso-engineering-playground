import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { PING_MESSAGE, READY_MESSAGE, isReadyMessage } from "./bridge";

const origin = "http://localhost:3000";
// Any distinct object stands in for the iframe's window.
const frame = {} as MessageEventSource;

describe("isReadyMessage", () => {
  it("accepts ready from the current iframe on the page's origin", () => {
    expect(
      isReadyMessage(
        { origin, source: frame, data: { type: READY_MESSAGE } },
        frame,
        origin,
      ),
    ).toBe(true);
  });

  it("rejects ready from another origin", () => {
    expect(
      isReadyMessage(
        {
          origin: "http://evil.example",
          source: frame,
          data: { type: READY_MESSAGE },
        },
        frame,
        origin,
      ),
    ).toBe(false);
  });

  it("rejects ready from another window", () => {
    expect(
      isReadyMessage(
        {
          origin,
          source: {} as MessageEventSource,
          data: { type: READY_MESSAGE },
        },
        frame,
        origin,
      ),
    ).toBe(false);
  });

  it("rejects ready while there is no iframe window", () => {
    expect(
      isReadyMessage(
        { origin, source: null, data: { type: READY_MESSAGE } },
        null,
        origin,
      ),
    ).toBe(false);
  });

  it("rejects any other message type", () => {
    expect(
      isReadyMessage(
        { origin, source: frame, data: { type: PING_MESSAGE } },
        frame,
        origin,
      ),
    ).toBe(false);
  });
});

// The static visualizer modules spell the names themselves. Read the handling
// and sending sites to catch drift from the embed's message names.
describe.each([
  ["the scene", "scene.js"],
  ["the product showcase", "product.js"],
])("message names for %s", (_, file) => {
  const namesAt = (site: RegExp) => {
    const source = readFileSync(
      new URL(`../../../../visualizer-3d/public/${file}`, import.meta.url),
      "utf8",
    );
    return [
      ...new Set([...source.matchAll(site)].map((match) => match[1])),
    ].sort();
  };

  it("matches the handled ping message", () => {
    expect(
      namesAt(
        /event\.data\?\.type === ["'`](expresso:visualizer-[a-z-]+)["'`]/g,
      ),
    ).toEqual([PING_MESSAGE]);
  });

  it("matches the sent ready message", () => {
    expect(
      namesAt(
        /postMessage\(\s*\{\s*type:\s*["'`](expresso:visualizer-[a-z-]+)["'`]/g,
      ),
    ).toEqual([READY_MESSAGE]);
  });
});
