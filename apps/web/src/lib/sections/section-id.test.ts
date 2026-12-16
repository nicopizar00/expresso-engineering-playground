import { expect, it } from "vitest";
import { parseSectionId, visibleSections } from "./section-id";

it.each(["catalog", "orders", "health", "load"])("keeps %s", (id) =>
  expect(parseSectionId(id)).toBe(id),
);
it.each(["performance", "dev", null, "", "HEALTH"])(
  "falls back to catalog for %s",
  (v) => expect(parseSectionId(v)).toBe("catalog"),
);

it("hides the Grafana sections on request", () => {
  expect(visibleSections(true)).toEqual(["catalog", "orders"]);
  expect(visibleSections(false)).toEqual([
    "catalog",
    "orders",
    "health",
    "load",
  ]);
});
it("falls back to catalog for a hidden section", () =>
  expect(parseSectionId("health", visibleSections(true))).toBe("catalog"));
