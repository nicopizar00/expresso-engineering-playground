"use client";

import { useRef, useState } from "react";
import {
  X,
  Coffee,
  UtensilsCrossed,
  Package,
  Plus,
  Check,
  Loader2,
  AlertCircle,
} from "lucide-react";
import { Product, ProductCategory } from "@/lib/api/expresso-api";
import { useCart } from "@/components/cart/CartProvider";
import { addToCartFailure } from "@/lib/api/add-to-cart-failure";
import { useDialogA11y } from "@/lib/hooks/useDialogA11y";

import { ProductCupVisual } from "./ProductCupVisual";

interface ProductQuickViewProps {
  product: Product;
  onClose: () => void;
}

const categoryConfig: Record<
  ProductCategory,
  { icon: typeof Coffee; color: string; label: string }
> = {
  drink: { icon: Coffee, color: "var(--drink)", label: "Drink" },
  food: { icon: UtensilsCrossed, color: "var(--food)", label: "Food" },
  accessory: { icon: Package, color: "var(--accessory)", label: "Accessory" },
};

function formatMoney(amountMinor: number, currency: string): string {
  return `${(amountMinor / 100).toFixed(2)} ${currency}`;
}

export function ProductQuickView({ product, onClose }: ProductQuickViewProps) {
  const { addItem, refreshCart } = useCart();
  const [isAdding, setIsAdding] = useState(false);
  const [justAdded, setJustAdded] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const modalRef = useRef<HTMLDivElement>(null);

  useDialogA11y({ open: true, onClose, containerRef: modalRef });

  const category = categoryConfig[product.category];

  async function handleAddToCart() {
    if (isAdding) return;

    setIsAdding(true);
    setError(null);
    try {
      await addItem({ productId: product.productId, quantity: 1 });
      setJustAdded(true);
      setTimeout(() => {
        setJustAdded(false);
        onClose();
      }, 1000);
    } catch (err) {
      console.error("Failed to add item to cart:", err);
      const failure = addToCartFailure(err);
      setError(failure.message);
      if (failure.refreshCart) refreshCart();
    } finally {
      setIsAdding(false);
    }
  }

  return (
    <>
      {/* Backdrop */}
      <div
        className="fixed inset-0 z-50 bg-black/50 transition-opacity animate-fadeIn"
        onClick={onClose}
        aria-hidden="true"
      />

      {/* Modal */}
      <div
        ref={modalRef}
        tabIndex={-1}
        className="fixed inset-4 sm:inset-auto sm:left-1/2 sm:top-1/2 sm:-translate-x-1/2 sm:-translate-y-1/2 z-50 w-auto sm:w-full sm:max-w-lg rounded-lg overflow-hidden animate-slideUp"
        style={{
          backgroundColor: "var(--card)",
          maxHeight: "calc(100vh - 2rem)",
          overflowY: "auto",
          boxShadow: "var(--shadow-lg)",
        }}
        role="dialog"
        aria-modal="true"
        aria-labelledby="quickview-title"
      >
        {/* Close button */}
        <button
          onClick={onClose}
          className="absolute right-3 top-3 z-10 p-2 rounded-full transition-colors"
          style={{
            backgroundColor: "var(--secondary)",
            color: "var(--foreground)",
          }}
          aria-label="Close"
        >
          <X className="h-4 w-4" />
        </button>

        <div
          className="relative w-full aspect-video flex items-center justify-center"
          style={{ backgroundColor: "var(--secondary)" }}
        >
          <ProductCupVisual
            category={product.category}
            icon={category.icon}
            color={category.color}
            iconClassName="h-20 w-20"
          />

          {/* Category badge */}
          <span
            className="absolute top-3 left-3 px-2 py-1 text-xs font-medium rounded-md"
            style={{
              backgroundColor: "var(--card)",
              color: category.color,
            }}
          >
            {category.label}
          </span>
        </div>

        {/* Content */}
        <div className="p-6 space-y-4">
          <div>
            <h2
              id="quickview-title"
              className="text-xl font-bold"
              style={{ color: "var(--foreground)" }}
            >
              {product.name}
            </h2>
            <p
              className="text-xs font-mono mt-1"
              style={{ color: "var(--muted-foreground)" }}
            >
              SKU: {product.sku}
            </p>
          </div>

          <p
            className="text-sm leading-relaxed"
            style={{ color: "var(--muted-foreground)" }}
          >
            {product.description}
          </p>

          <div className="flex items-center justify-between">
            <p
              className="text-2xl font-bold"
              style={{ color: "var(--foreground)" }}
            >
              {formatMoney(product.price.amountMinor, product.price.currency)}
            </p>
          </div>

          {/* Add to cart button */}
          <button
            onClick={handleAddToCart}
            disabled={isAdding}
            className="flex items-center justify-center gap-2 w-full px-4 py-3 rounded-md text-sm font-medium transition-all disabled:opacity-50 disabled:cursor-not-allowed"
            style={{
              backgroundColor: justAdded ? "var(--success)" : "var(--primary)",
              color: justAdded
                ? "var(--success-foreground)"
                : "var(--primary-foreground)",
            }}
          >
            {isAdding ? (
              <>
                <Loader2 className="h-5 w-5 animate-spin" />
                <span>Adding...</span>
              </>
            ) : justAdded ? (
              <>
                <Check className="h-5 w-5" />
                <span>Added to Cart!</span>
              </>
            ) : (
              <>
                <Plus className="h-5 w-5" />
                <span>Add to Cart</span>
              </>
            )}
          </button>

          {error && (
            <p
              role="alert"
              className="flex items-center gap-2 text-sm"
              style={{ color: "var(--destructive)" }}
            >
              <AlertCircle className="h-4 w-4 shrink-0" />
              {error}
            </p>
          )}
        </div>
      </div>
    </>
  );
}
