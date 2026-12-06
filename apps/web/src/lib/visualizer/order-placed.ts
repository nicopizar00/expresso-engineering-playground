/**
 * The one-time message that tells the embedded scene an order was placed, so
 * the visitor's own cup drops without waiting for the scene stream to carry
 * the order. Unlike the selection message, it is an event: it is sent once
 * per order and never replayed when the iframe loads or reloads.
 */
export const ORDER_PLACED_MESSAGE = "expresso:visualizer-order-placed";

/** The order ID to post into the scene, or null when there is nothing new. */
export function orderToAnnounce(
  placedOrderId: string | null,
  lastSentOrderId: string | null,
): string | null {
  if (!placedOrderId || placedOrderId === lastSentOrderId) return null;
  return placedOrderId;
}
