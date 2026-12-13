import type { ProductCategory } from "@/lib/api/expresso-api";

export const PRODUCT_CUP_PATH = "/viz/product.html";

export function productCupSrc(category: ProductCategory): string | null {
  return category === "drink" ? PRODUCT_CUP_PATH : null;
}
