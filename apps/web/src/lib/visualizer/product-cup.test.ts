import { describe, expect, it } from "vitest";
import { productCupSrc } from "./product-cup";

describe("productCupSrc", () => {
  it("returns the showcase path for drinks", () => {
    expect(productCupSrc("drink")).toBe("/viz/product.html");
  });

  it("returns null for food", () => {
    expect(productCupSrc("food")).toBeNull();
  });

  it("returns null for accessories", () => {
    expect(productCupSrc("accessory")).toBeNull();
  });
});
