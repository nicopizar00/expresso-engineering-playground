import { expect, it } from "vitest";
import { parseSectionId } from "./section-id";

it.each(["catalog", "orders", "health", "load"])("keeps %s", (id) =>
  expect(parseSectionId(id)).toBe(id),
);
it.each(["performance", "dev", null, "", "HEALTH"])(
  "falls back to catalog for %s",
  (v) => expect(parseSectionId(v)).toBe("catalog"),
);
