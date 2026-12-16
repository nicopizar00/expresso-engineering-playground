import type { Order } from "./orders.types";

// The unauthenticated order routes show every order to everyone. A username is
// already public there, but an email was typed by the buyer and may belong to
// someone who never used the store, so only its first character is shown.
export function toPublicOrder(order: Order): Order {
  if (!order.owner || !("email" in order.owner)) return order;
  return {
    ...order,
    owner: { email: `${order.owner.email.charAt(0)}***@***` },
  };
}
