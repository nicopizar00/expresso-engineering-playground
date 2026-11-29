// The API section's "Cart - Add Item" card: post the product its select
// shows. A chosen ID that is not among the loaded products (empty, or a
// retired ID) falls back to the first loaded product; with no products
// loaded the card shows a text input, so keep what was typed.
export function productToAdd(
  chosen: string,
  products: ReadonlyArray<{ productId: string }> | null,
): string {
  if (!products || products.length === 0) return chosen;
  return products.some((p) => p.productId === chosen)
    ? chosen
    : products[0]!.productId;
}
