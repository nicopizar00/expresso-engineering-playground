import { describe, expect, it } from "vitest";
import { countLabel } from "./count-label";

describe("countLabel", () => {
  it.each([
    [0, "product", undefined, "0 products"],
    [1, "product", undefined, "1 product"],
    [2, "item", undefined, "2 items"],
    [1, "accessory", "accessories", "1 accessory"],
    [3, "accessory", "accessories", "3 accessories"],
  ] as const)("%i %s", (count, singular, plural, expected) => {
    expect(countLabel(count, singular, plural)).toBe(expected);
  });
});
