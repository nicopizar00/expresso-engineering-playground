import { describe, expect, it } from "vitest";
import { productToAdd } from "./product-to-add";

const products = [{ productId: "prod_espresso" }, { productId: "prod_latte" }];

describe("productToAdd", () => {
  it("falls back to the first loaded product when nothing is chosen", () => {
    expect(productToAdd("", products)).toBe("prod_espresso");
  });

  it("replaces a product that is not loaded with the first loaded one", () => {
    expect(productToAdd("prod_espresso_001", products)).toBe("prod_espresso");
  });

  it("keeps a chosen product that is loaded", () => {
    expect(productToAdd("prod_latte", products)).toBe("prod_latte");
  });

  it("keeps what was typed when no products are loaded", () => {
    expect(productToAdd("prod_typed", null)).toBe("prod_typed");
    expect(productToAdd("prod_typed", [])).toBe("prod_typed");
  });
});
