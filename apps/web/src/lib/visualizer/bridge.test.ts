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
