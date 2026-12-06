import { describe, expect, it } from "vitest";
import { ExpressoApiError } from "./expresso-api";
import { addToCartFailure } from "./add-to-cart-failure";

const RETRY = {
  message: "Could not add to cart. Please try again.",
  refreshCart: false,
};

describe("addToCartFailure", () => {
  it("explains the one-cup rule and refreshes the cart on a 409", () => {
    const err = new ExpressoApiError("POST", "/cart/items", 409, {
      statusCode: 409,
      error: {
        message:
          "cart already holds the one allowed cup; place the order or wait for it to clear",
      },
    });
    expect(addToCartFailure(err)).toEqual({
      message:
        "Your cart already holds a cup. Place the order before adding another.",
      refreshCart: true,
    });
  });

  it("asks for a retry on a server error", () => {
    const err = new ExpressoApiError("POST", "/cart/items", 500, {
      message: "cart unavailable",
    });
    expect(addToCartFailure(err)).toEqual(RETRY);
  });

  it("asks for a retry on a network error", () => {
    expect(addToCartFailure(new TypeError("Failed to fetch"))).toEqual(RETRY);
  });
});
