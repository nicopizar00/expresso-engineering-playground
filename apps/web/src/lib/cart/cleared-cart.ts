import type { Cart } from "@/lib/api/expresso-api";

/**
 * The cart as it reads once the order for `cartId` is placed: empty, with no
 * reservation, as the BFF returns it after checkout. A cart with another ID
 * is returned unchanged, so a checkout response that arrives late cannot
 * clear a newer cart.
 */
export function clearedCart(
  cart: Cart | undefined,
  cartId: string,
): Cart | undefined {
  if (!cart || cart.cartId !== cartId) return cart;
  return {
    ...cart,
    cartId: null,
    items: [],
    itemCount: 0,
    total: { ...cart.total, amountMinor: 0 },
    expiresAt: null,
  };
}
