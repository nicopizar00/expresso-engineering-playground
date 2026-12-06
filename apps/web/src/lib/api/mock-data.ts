/**
 * Mock data for demo mode.
 *
 * This file provides static fixtures for frontend demonstration when the BFF
 * is not running. All data shapes mirror the contracts defined in the BFF
 * modules (apps/bff/src/modules/*).
 *
 * ## Scenario System
 *
 * The mock layer supports scenarios for testing different UI states:
 * - happy: Normal operation with the one seeded product (includes checkout success)
 * - empty: Empty catalog and orders
 * - loading: Artificial delay (2s) to see loading states
 * - error: Simulate API failures (500/503)
 * - cart-filled: The cup pre-added to the cart, for checkout testing
 * - checkout-failure: Checkout always fails
 *
 * The data mirrors the live shop: the product and the order `ord_demo` that
 * apps/bff/prisma/seed.ts seeds, and a cart of at most one cup. The mock
 * client in expresso-api.ts applies the BFF's cart rules.
 *
 * Note: Visualizer configured/missing states are controlled by the
 * NEXT_PUBLIC_VISUALIZER_URL environment variable, not by mock scenarios.
 *
 * TODO(types): Import types from @mini-commerce/contracts once promoted.
 * TODO(api-wire): Replace mock API with repository adapter when ready.
 */

import type {
  Product,
  Cart,
  CartItem,
  Order,
  HealthReport,
  CheckoutResponse,
  Money,
} from "./expresso-api";

// ---------------------------------------------------------------------------
// Scenario Management
// ---------------------------------------------------------------------------

export type MockScenario =
  | "happy"
  | "empty"
  | "loading"
  | "error"
  | "cart-filled"
  | "checkout-failure";

let currentScenario: MockScenario = "happy";

export function setMockScenario(scenario: MockScenario): void {
  currentScenario = scenario;
  // Reset cart state when switching scenarios
  if (scenario === "empty") {
    mockCartItems = [];
  } else if (scenario === "cart-filled") {
    mockCartItems = [cupLine("ci_demo_001")];
  } else if (scenario === "happy") {
    mockCartItems = [];
  }
}

export function getMockScenario(): MockScenario {
  return currentScenario;
}

export function shouldSimulateError(): boolean {
  return currentScenario === "error" || currentScenario === "checkout-failure";
}

function shouldSimulateEmpty(): boolean {
  return currentScenario === "empty";
}

export function getExtraLatency(): number {
  return currentScenario === "loading" ? 2000 : 0;
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function money(amountMinor: number, currency = "EUR"): Money {
  return { amountMinor, currency };
}

function generateId(prefix: string): string {
  return `${prefix}_${Math.random().toString(36).slice(2, 10)}`;
}

// ---------------------------------------------------------------------------
// Mock Products: the one product apps/bff/prisma/seed.ts seeds
// ---------------------------------------------------------------------------

const CUP_OF_COFFEE: Product = {
  productId: "prod_espresso",
  sku: "SKU-ESP-01",
  name: "Cup of Coffee",
  description: "The one orderable product in this slice.",
  category: "drink",
  price: money(180),
};

const FULL_PRODUCT_CATALOG: Product[] = [CUP_OF_COFFEE];

function cupLine(itemId: string): CartItem {
  return {
    itemId,
    productId: CUP_OF_COFFEE.productId,
    name: CUP_OF_COFFEE.name,
    unitPrice: CUP_OF_COFFEE.price,
    quantity: 1,
    lineTotal: CUP_OF_COFFEE.price,
  };
}

export function getMockProducts(): Product[] {
  if (shouldSimulateEmpty()) {
    return [];
  }
  return FULL_PRODUCT_CATALOG;
}

// ---------------------------------------------------------------------------
// Mock Cart State (aligned with BFF cart.types.ts)
// TODO(state): Replace localStorage cart with proper backend cart session
// ---------------------------------------------------------------------------

let mockCartItems: CartItem[] = [];

function calculateCartTotal(): Money {
  const total = mockCartItems.reduce(
    (sum, item) => sum + item.lineTotal.amountMinor,
    0,
  );
  return money(total);
}

function buildMockCart(): Cart {
  return {
    cartId: mockCartItems.length > 0 ? "cart_demo_001" : null,
    items: [...mockCartItems],
    itemCount: mockCartItems.reduce((sum, item) => sum + item.quantity, 0),
    total: calculateCartTotal(),
    // Demo mode doesn't simulate the 1-hour reservation TTL.
    expiresAt: null,
    updatedAt: new Date().toISOString(),
  };
}

export function getMockCart(): Cart {
  return buildMockCart();
}

// Adds the one line the cart may hold. The mock client checks the BFF's rules
// (quantity 1, an empty cart, a known product) before calling this.
export function addMockCartItem(productId: string): Cart {
  const product = FULL_PRODUCT_CATALOG.find((p) => p.productId === productId);
  if (!product) {
    throw new Error(`Product not found: ${productId}`);
  }
  mockCartItems = [cupLine(generateId("ci"))];
  return buildMockCart();
}

export function hasMockCartItem(itemId: string): boolean {
  return mockCartItems.some((item) => item.itemId === itemId);
}

function clearMockCart(): void {
  mockCartItems = [];
}

// ---------------------------------------------------------------------------
// Mock Orders (aligned with BFF orders.types.ts)
// ---------------------------------------------------------------------------

// Stored without the read-time temperature fields; withTemperature() adds
// them on the way out, mirroring the BFF.
type StoredMockOrder = Omit<Order, "temperature" | "coolsAt">;
const MOCK_COOL_DOWN_MS = 5 * 60 * 1000;

function withTemperature(order: StoredMockOrder): Order {
  const placed = Date.parse(order.placedAt);
  return {
    ...order,
    temperature: Date.now() - placed < MOCK_COOL_DOWN_MS ? "hot" : "cold",
    coolsAt: new Date(placed + MOCK_COOL_DOWN_MS).toISOString(),
  };
}

const mockOrders: Map<string, StoredMockOrder> = new Map();

// Orders placed through createMockOrder() in this page session — the demo
// stand-in for the BFF's per-`sid` ownership. The sample order is nobody's.
const myMockOrderIds = new Set<string>();

// The order apps/bff/prisma/seed.ts seeds, so a lookup of `ord_demo` works in
// both modes. Its two lines predate the one-cup cart.
const sampleOrder: StoredMockOrder = {
  orderId: "ord_demo",
  customerName: "Demo Customer",
  owner: null,
  lines: [
    {
      productId: "prod_espresso",
      name: "Espresso",
      quantity: 2,
      unitPrice: money(180),
      lineTotal: money(360),
    },
    {
      productId: "prod_cookie",
      name: "Cookie",
      quantity: 1,
      unitPrice: money(200),
      lineTotal: money(200),
    },
  ],
  total: money(560),
  placedAt: "2026-05-14T12:00:00.000Z",
  updatedAt: "2026-05-14T12:00:00.000Z",
};
mockOrders.set(sampleOrder.orderId, sampleOrder);

export function createMockOrder(): CheckoutResponse {
  if (currentScenario === "checkout-failure") {
    throw new Error("Payment processing failed (mock error)");
  }

  const orderId = generateId("ord");
  const cart = buildMockCart();
  const placedAt = new Date().toISOString();

  const order: StoredMockOrder = {
    orderId,
    customerName: null,
    owner: null,
    lines: cart.items.map((item) => ({
      productId: item.productId,
      name: item.name,
      quantity: item.quantity,
      unitPrice: item.unitPrice,
      lineTotal: item.lineTotal,
    })),
    total: cart.total,
    placedAt,
    updatedAt: placedAt,
  };

  mockOrders.set(orderId, order);
  myMockOrderIds.add(orderId);
  clearMockCart();

  return {
    orderId,
    // mockApi.checkout() only reaches here after confirming the cart is
    // non-empty, so cartId is guaranteed non-null at this point.
    cartId: cart.cartId!,
    customerName: null,
    total: cart.total,
    placedAt,
  };
}

export function getMockOrder(orderId: string): Order | null {
  if (shouldSimulateEmpty()) {
    return null;
  }
  const order = mockOrders.get(orderId);
  return order ? withTemperature(order) : null;
}

function newestFirst(a: StoredMockOrder, b: StoredMockOrder): number {
  return Date.parse(b.placedAt) - Date.parse(a.placedAt);
}

// Unpaged: the mock holds a handful of orders, so nextCursor is always null.
export function getAllMockOrders(): { items: Order[]; nextCursor: null } {
  if (shouldSimulateEmpty()) {
    return { items: [], nextCursor: null };
  }
  return {
    nextCursor: null,
    items: Array.from(mockOrders.values())
      .sort(newestFirst)
      .map(withTemperature),
  };
}

// Unpaged: the mock holds a handful of orders, so nextCursor is always null.
export function getMyMockOrders(): { items: Order[]; nextCursor: null } {
  if (shouldSimulateEmpty()) {
    return { items: [], nextCursor: null };
  }
  return {
    nextCursor: null,
    items: Array.from(mockOrders.values())
      .filter((o) => myMockOrderIds.has(o.orderId))
      .sort(newestFirst)
      .map(withTemperature),
  };
}

// ---------------------------------------------------------------------------
// Mock Health (aligned with BFF health.service.ts)
// ---------------------------------------------------------------------------

export function getMockHealth(): HealthReport {
  if (shouldSimulateError()) {
    throw new Error("Health check failed (mock error)");
  }
  return {
    status: "ok",
    service: "bff",
    version: "0.0.0-demo",
    uptimeSeconds: Math.floor((Date.now() / 1000) % 86400),
    checks: { db: "skipped" },
  };
}
