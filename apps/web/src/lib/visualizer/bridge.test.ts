import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  PING_MESSAGE,
  READY_MESSAGE,
  SELECTION_MESSAGE,
  isReadyMessage,
} from "./bridge";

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

// The scene is a static module outside this package, so it spells the names
// itself; a rename on one side would leave the embed waiting for a message
// the other side never sends. Names are read where the scene handles and
// sends them, so a name left only in a comment or an unused string does not
// count.
describe("message names", () => {
  const scene = readFileSync(
    new URL("../../../../visualizer-3d/public/scene.js", import.meta.url),
    "utf8",
  );
  const namesAt = (site: RegExp) =>
    [...new Set([...scene.matchAll(site)].map((match) => match[1]))].sort();

  it("match the messages the scene handles", () => {
    expect(
      namesAt(
        /event\.data\?\.type === ["'`](expresso:visualizer-[a-z-]+)["'`]/g,
      ),
    ).toEqual([PING_MESSAGE, SELECTION_MESSAGE].sort());
  });

  it("match the message the scene sends", () => {
    expect(
      namesAt(
        /postMessage\(\s*\{\s*type:\s*["'`](expresso:visualizer-[a-z-]+)["'`]/g,
      ),
    ).toEqual([READY_MESSAGE]);
  });
});
