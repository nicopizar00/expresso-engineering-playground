import { describe, expect, it } from "vitest";
import { orderToAnnounce } from "./order-placed";

describe("orderToAnnounce", () => {
  it("announces a newly placed order", () => {
    expect(orderToAnnounce("ord_1", null)).toBe("ord_1");
  });

  it("does not announce the same order twice", () => {
    expect(orderToAnnounce("ord_1", "ord_1")).toBeNull();
  });

  it("announces nothing without a placed order", () => {
    expect(orderToAnnounce(null, null)).toBeNull();
    expect(orderToAnnounce(null, "ord_1")).toBeNull();
    expect(orderToAnnounce("", null)).toBeNull();
  });

  it("announces a second, different order", () => {
    expect(orderToAnnounce("ord_2", "ord_1")).toBe("ord_2");
  });
});
