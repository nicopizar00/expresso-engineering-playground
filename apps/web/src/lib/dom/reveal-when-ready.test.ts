import { describe, expect, it } from "vitest";
import { revealWhenReady } from "./reveal-when-ready";

// A frame queue the test drains by hand, in place of requestAnimationFrame.
function frames() {
  const queue: Array<() => void> = [];
  let scheduled = 0;
  return {
    nextFrame: (cb: () => void) => {
      scheduled += 1;
      queue.push(cb);
    },
    run: () => {
      while (queue.length > 0) queue.shift()!();
    },
    scheduled: () => scheduled,
  };
}

describe("revealWhenReady", () => {
  it("reveals a target that is already there without waiting a frame", () => {
    const f = frames();
    const revealed: string[] = [];
    revealWhenReady(
      () => "panel",
      (t) => revealed.push(t),
      f.nextFrame,
    );
    expect(revealed).toEqual(["panel"]);
    expect(f.scheduled()).toBe(0);
  });

  it("reveals the target once, on the frame it appears", () => {
    const f = frames();
    const revealed: string[] = [];
    let calls = 0;
    revealWhenReady(
      () => (++calls >= 4 ? "panel" : null),
      (t) => revealed.push(t),
      f.nextFrame,
    );
    f.run();
    expect(revealed).toEqual(["panel"]);
    expect(f.scheduled()).toBe(3);
  });

  it("gives up after maxFrames when the target never appears", () => {
    const f = frames();
    const revealed: string[] = [];
    revealWhenReady(
      () => null,
      (t: string) => revealed.push(t),
      f.nextFrame,
      5,
    );
    f.run();
    expect(revealed).toEqual([]);
    expect(f.scheduled()).toBe(5);
  });
});
