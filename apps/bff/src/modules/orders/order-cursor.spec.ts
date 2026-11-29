import { describe, expect, it } from "vitest";
import {
  compareOrderKeys,
  decodeOrderCursor,
  encodeOrderCursor,
  type OrderKey,
} from "./order-cursor";

const b64 = (s: string) => Buffer.from(s, "utf8").toString("base64url");

describe("order cursor", () => {
  it("decodes what it encodes", () => {
    const key: OrderKey = {
      placedAt: "2026-11-29T01:27:07.091Z",
      orderId: "ord_14382",
    };
    expect(decodeOrderCursor(encodeOrderCursor(key))).toEqual(key);
  });

  it.each([
    ["empty", ""],
    ["not base64url", "%%%"],
    ["no separator", b64("no-separator")],
    ["unparseable placedAt", b64("not-a-date|ord_1")],
    ["empty orderId", b64("2026-11-29T00:00:00.000Z|")],
  ])("rejects a malformed cursor (%s)", (_label, cursor) => {
    expect(decodeOrderCursor(cursor)).toBeNull();
  });

  it("orders keys by placedAt, then by orderId on a tie", () => {
    const at = (placedAt: string, orderId: string): OrderKey => ({
      placedAt,
      orderId,
    });
    const t = "2026-11-29T00:00:00.000Z";
    expect(
      compareOrderKeys(at("2026-11-28T00:00:00.000Z", "ord_9"), at(t, "ord_1")),
    ).toBeLessThan(0);
    expect(compareOrderKeys(at(t, "ord_101"), at(t, "ord_102"))).toBeLessThan(
      0,
    );
    expect(
      compareOrderKeys(at(t, "ord_102"), at(t, "ord_101")),
    ).toBeGreaterThan(0);
    expect(compareOrderKeys(at(t, "ord_1"), at(t, "ord_1"))).toBe(0);
  });
});
