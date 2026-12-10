import { describe, expect, it } from "vitest";
import type { Cart } from "@/lib/api/expresso-api";
import { clearedCart } from "./cleared-cart";

const cart: Cart = {
  cartId: "cart_1",
  items: [
    {
      itemId: "line_1",
      productId: "prod_espresso",
      name: "Cup of Coffee",
      unitPrice: { amountMinor: 350, currency: "USD" },
      quantity: 1,
      lineTotal: { amountMinor: 350, currency: "USD" },
    },
  ],
  itemCount: 1,
  total: { amountMinor: 350, currency: "USD" },
  expiresAt: "2026-12-10T13:00:00.000Z",
  updatedAt: "2026-12-10T12:00:00.000Z",
};

describe("clearedCart", () => {
  it("empties the cart that was checked out", () => {
    expect(clearedCart(cart, "cart_1")).toEqual({
      ...cart,
      cartId: null,
      items: [],
      itemCount: 0,
      total: { amountMinor: 0, currency: "USD" },
      expiresAt: null,
    });
  });

  it("leaves a different cart alone", () => {
    expect(clearedCart(cart, "cart_other")).toBe(cart);
  });

  it("leaves a cart that has not loaded alone", () => {
    expect(clearedCart(undefined, "cart_1")).toBeUndefined();
  });
});
