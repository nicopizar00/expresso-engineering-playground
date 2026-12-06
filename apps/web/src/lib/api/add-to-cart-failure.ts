import { ExpressoApiError } from "./expresso-api";

// The BFF answers 409 when the cart already holds the one allowed cup; a
// retry cannot succeed until the order is placed or the cart clears. The
// page's cart may not show that cup yet (another tab added it), so the
// caller refetches the cart.
export function addToCartFailure(err: unknown): {
  message: string;
  refreshCart: boolean;
} {
  if (err instanceof ExpressoApiError && err.status === 409) {
    return {
      message:
        "Your cart already holds a cup. Place the order before adding another.",
      refreshCart: true,
    };
  }
  return {
    message: "Could not add to cart. Please try again.",
    refreshCart: false,
  };
}
