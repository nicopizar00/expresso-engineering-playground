/**
 * Centralized BFF client for the mini-commerce / Expresso playground.
 *
 * All HTTP traffic from the web app goes through here. Visual components
 * MUST NOT import `fetch` directly; they receive view models
 * produced from these responses.
 *
 * The base URL comes from NEXT_PUBLIC_API_BASE_URL (root `.env` ->
 * `apps/web/.env.local` override). The fallback keeps the client usable in
 * `next dev` without any env file. Never hardcode a non-local URL here.
 *
 * ## Demo Mode
 *
 * Set NEXT_PUBLIC_DEMO_MODE=true to use mock data instead of the BFF.
 * This allows full frontend exploration without running the backend.
 *
 * ## Endpoint Verification (as of 2026-05)
 *
 * The following endpoints are VERIFIED against BFF controllers:
 *
 * | Endpoint                     | BFF Controller       | Status    |
 * |------------------------------|----------------------|-----------|
 * | GET  /health                 | health.controller    | VERIFIED  |
 * | GET  /products               | catalog.controller   | VERIFIED  |
 * | GET  /products/:id           | catalog.controller   | VERIFIED  |
 * | GET    /cart                 | cart.controller      | VERIFIED  |
 * | POST   /cart/items           | cart.controller      | VERIFIED  |
 * | PATCH  /cart/items/:itemId   | cart.controller      | VERIFIED  |
 * | DELETE /cart/items/:itemId   | cart.controller      | VERIFIED  |
 * | POST   /orders               | checkout.controller  | VERIFIED  |
 * | GET    /orders/:id           | orders.controller    | VERIFIED  |
 * | GET    /orders?owner=session | orders.controller    | VERIFIED  |
 * | GET    /orders               | orders.controller    | VERIFIED  |
 * | POST   /auth/register        | auth.controller      | VERIFIED  |
 * | POST   /auth/login           | auth.controller      | VERIFIED  |
 * | POST   /auth/logout          | auth.controller      | VERIFIED  |
 * | GET    /me                   | me.controller        | VERIFIED  |
 * | GET    /me/orders            | account.controller   | VERIFIED  |
 * | GET    /me/hot-status        | account.controller   | VERIFIED  |
 *
 * All endpoints are reached through the same-origin /api/bff proxy in the
 * browser (next.config.mjs rewrites it to the internal BFF container).
 */

import {
  getMockCart,
  getMockProducts,
  addMockCartItem,
  hasMockCartItem,
  createMockOrder,
  getMockOrder,
  getAllMockOrders,
  getMyMockOrders,
  getMockHealth,
  shouldSimulateError,
  getExtraLatency,
  setMockScenario,
  getMockScenario,
  type MockScenario,
} from "./mock-data";

// ---------------------------------------------------------------------------
// Types - canonical wire shapes re-exported from @mini-commerce/contracts.
// The contracts package is the single source of truth shared with the BFF.
// Any drift between this file and the BFF DTOs surfaces as a tsc error.
// ---------------------------------------------------------------------------

import type {
  Money,
  ProductCategory,
  Product,
  ProductsResponse,
  CartItem,
  Cart,
  AddCartItemRequest,
  UpdateCartItemRequest,
  CheckoutRequest,
  CheckoutResponse,
  OrderTemperature,
  Order,
  OrdersResponse,
  OrderStatusResponse,
  HealthReport,
  AuthUser,
  RegisterRequest,
  LoginRequest,
  MeResponse,
  AccountOrdersResponse,
  HotStatusResponse,
  OrderOwner,
  OrderFor,
} from "@mini-commerce/contracts";

export type {
  Money,
  ProductCategory,
  Product,
  ProductsResponse,
  CartItem,
  Cart,
  CheckoutResponse,
  OrderTemperature,
  Order,
  OrdersResponse,
  OrderStatusResponse,
  HealthReport,
  AuthUser,
  RegisterRequest,
  LoginRequest,
  MeResponse,
  AccountOrdersResponse,
  HotStatusResponse,
  OrderOwner,
  OrderFor,
};

// Legacy aliases retained for callers in apps/web.
export type AddCartItemInput = AddCartItemRequest;
export type UpdateCartItemInput = UpdateCartItemRequest;
export type CheckoutInput = CheckoutRequest;

// ---------------------------------------------------------------------------
// Demo Mode Detection
// ---------------------------------------------------------------------------

function isDemoMode(): boolean {
  if (typeof window === "undefined") {
    // Server-side: check env
    return process.env.NEXT_PUBLIC_DEMO_MODE === "true";
  }
  // Client-side: check env (baked at build) or localStorage override
  return (
    process.env.NEXT_PUBLIC_DEMO_MODE === "true" ||
    localStorage.getItem("expresso_demo_mode") === "true"
  );
}

/**
 * Toggle demo mode at runtime (client-side only).
 * Useful for development and demonstrations.
 */
export function setDemoMode(enabled: boolean): void {
  if (typeof window !== "undefined") {
    if (enabled) {
      localStorage.setItem("expresso_demo_mode", "true");
    } else {
      localStorage.removeItem("expresso_demo_mode");
    }
    // Reload to apply
    window.location.reload();
  }
}

export function getDemoModeStatus(): boolean {
  return isDemoMode();
}

// Re-export scenario management for demo controls
export { setMockScenario, getMockScenario, type MockScenario };

// ---------------------------------------------------------------------------
// HTTP Client
// ---------------------------------------------------------------------------

// The browser talks to the web app's own origin via the /api/bff proxy
// (next.config.mjs rewrites it to the internal BFF container). Server-side code
// reaches the BFF directly over the internal network. NEXT_PUBLIC_API_BASE_URL
// is an explicit escape hatch that overrides both when set.
const BROWSER_PROXY_BASE = "/api/bff";
const SERVER_BASE_FALLBACK = "http://localhost:3001";

function resolveBaseUrl(): string {
  // Read at call time, not module load time, so SSR + test overrides work.
  const override = process.env.NEXT_PUBLIC_API_BASE_URL?.trim();
  if (override && override.length > 0) {
    return override.replace(/\/$/, "");
  }
  if (typeof window === "undefined") {
    // SSR / route handlers run inside the web container — go straight to the
    // internal BFF service name (set by compose) or the host fallback.
    return (process.env.BFF_INTERNAL_URL || SERVER_BASE_FALLBACK).replace(
      /\/$/,
      "",
    );
  }
  return BROWSER_PROXY_BASE;
}

export class ExpressoApiError extends Error {
  constructor(
    readonly method: string,
    readonly path: string,
    readonly status: number,
    readonly body: unknown,
    detail = "",
  ) {
    super(`${method} ${path} → HTTP ${status}${detail}`);
    this.name = "ExpressoApiError";
  }
}

async function request<T>(
  method: string,
  path: string,
  body?: unknown,
  init?: RequestInit,
): Promise<T> {
  const url = `${resolveBaseUrl()}${path}`;
  const res = await fetch(url, {
    method,
    headers: body ? { "content-type": "application/json" } : undefined,
    body: body ? JSON.stringify(body) : undefined,
    // TODO(api-wire): Add AbortController + per-call timeout for production use
    ...init,
  });

  const text = await res.text();
  let parsed: unknown = null;
  let isJson = true;
  if (text.length > 0) {
    try {
      parsed = JSON.parse(text);
    } catch {
      parsed = text;
      isJson = false;
    }
  }

  if (!res.ok) {
    throw new ExpressoApiError(method, path, res.status, parsed);
  }
  // The BFF answers in JSON, so anything else came from a host in front of it,
  // for example a page that says the service is waking up.
  if (!isJson) {
    throw new ExpressoApiError(
      method,
      path,
      res.status,
      parsed,
      " without JSON",
    );
  }
  return parsed as T;
}

// ---------------------------------------------------------------------------
// Mock Implementations
// ---------------------------------------------------------------------------

const mockApi = {
  async getHealth(): Promise<HealthReport> {
    await simulateLatency();
    if (shouldSimulateError()) {
      throw new ExpressoApiError("GET", "/health", 503, {
        message: "Service unavailable (mock)",
      });
    }
    return getMockHealth();
  },

  async getProducts(): Promise<ProductsResponse> {
    await simulateLatency();
    if (shouldSimulateError()) {
      throw new ExpressoApiError("GET", "/products", 500, {
        message: "Internal error (mock)",
      });
    }
    return { items: getMockProducts() };
  },

  async getProductById(productId: string): Promise<Product> {
    await simulateLatency();
    if (shouldSimulateError()) {
      throw new ExpressoApiError("GET", `/products/${productId}`, 500, {
        message: "Internal error (mock)",
      });
    }
    const products = getMockProducts();
    const product = products.find((p) => p.productId === productId);
    if (!product) {
      throw new ExpressoApiError("GET", `/products/${productId}`, 404, {
        message: "Product not found",
      });
    }
    return product;
  },

  // The BFF's cart rules (CUP-001), in its order and with its messages.
  async addCartItem(input: AddCartItemInput): Promise<Cart> {
    await simulateLatency();
    const path = "/cart/items";
    if (input.quantity !== 1) {
      throw mockError("POST", path, 400, "quantity must be exactly 1");
    }
    if (getMockCart().items.length > 0) {
      throw mockError(
        "POST",
        path,
        409,
        "cart already holds the one allowed cup; place the order or wait for it to clear",
      );
    }
    if (!getMockProducts().some((p) => p.productId === input.productId)) {
      throw mockError(
        "POST",
        path,
        404,
        `product ${input.productId} not found`,
      );
    }
    return addMockCartItem(input.productId);
  },

  async updateCartItem(
    itemId: string,
    input: UpdateCartItemInput,
  ): Promise<Cart> {
    await simulateLatency();
    const path = `/cart/items/${itemId}`;
    if (!hasMockCartItem(itemId)) {
      throw mockError("PATCH", path, 404, `Cart item ${itemId} not found`);
    }
    throw mockError(
      "PATCH",
      path,
      409,
      `cannot change quantity to ${input.quantity}; once selected, only Place Order is allowed`,
    );
  },

  async removeCartItem(itemId: string): Promise<Cart> {
    await simulateLatency();
    const path = `/cart/items/${itemId}`;
    if (!hasMockCartItem(itemId)) {
      throw mockError("DELETE", path, 404, `Cart item ${itemId} not found`);
    }
    throw mockError(
      "DELETE",
      path,
      409,
      "removal is not allowed once the cup is selected; place the order or wait for it to clear",
    );
  },

  async getCart(): Promise<Cart> {
    await simulateLatency();
    return getMockCart();
  },

  async checkout(_input: CheckoutInput): Promise<CheckoutResponse> {
    await simulateLatency(300);
    const cart = getMockCart();
    if (cart.items.length === 0) {
      throw new ExpressoApiError("POST", "/orders", 400, {
        message: "Cart is empty",
      });
    }
    return createMockOrder();
  },

  // The mock is unpaged: it ignores the cursor and returns nextCursor: null.
  async getOrders(_cursor?: string): Promise<OrdersResponse> {
    await simulateLatency();
    return getAllMockOrders();
  },

  async getMyOrders(): Promise<OrdersResponse> {
    await simulateLatency();
    return getMyMockOrders();
  },

  async getOrderById(orderId: string): Promise<Order> {
    await simulateLatency();
    const order = getMockOrder(orderId);
    if (!order) {
      throw new ExpressoApiError("GET", `/orders/${orderId}`, 404, {
        message: "Order not found",
      });
    }
    return order;
  },

  async getOrderStatus(orderId: string): Promise<OrderStatusResponse> {
    await simulateLatency();
    const order = getMockOrder(orderId);
    if (!order) {
      throw new ExpressoApiError("GET", `/orders/${orderId}/status`, 404, {
        message: "Order not found",
      });
    }
    return {
      orderId: order.orderId,
      temperature: order.temperature,
      placedAt: order.placedAt,
      coolsAt: order.coolsAt,
      checkedAt: new Date().toISOString(),
    };
  },

  async register(_input: RegisterRequest): Promise<AuthUser> {
    await simulateLatency();
    throw new ExpressoApiError("POST", "/auth/register", 503, {
      error: { message: "Accounts are not available in demo mode" },
    });
  },

  async login(_input: LoginRequest): Promise<AuthUser> {
    await simulateLatency();
    throw new ExpressoApiError("POST", "/auth/login", 503, {
      error: { message: "Accounts are not available in demo mode" },
    });
  },

  async logout(): Promise<void> {
    await simulateLatency();
  },

  async getMe(): Promise<MeResponse> {
    await simulateLatency();
    return { user: null };
  },

  async getAccountOrders(): Promise<AccountOrdersResponse> {
    await simulateLatency();
    throw new ExpressoApiError("GET", "/me/orders", 401, {
      error: { message: "sign in to see your orders" },
    });
  },

  async getHotStatus(): Promise<HotStatusResponse> {
    await simulateLatency();
    throw new ExpressoApiError("GET", "/me/hot-status", 401, {
      error: { message: "sign in to see your hot coffees" },
    });
  },
};

// The BFF's error body: { statusCode, error: { message } }.
function mockError(
  method: string,
  path: string,
  status: number,
  message: string,
): ExpressoApiError {
  return new ExpressoApiError(method, path, status, {
    statusCode: status,
    error: { message },
  });
}

function simulateLatency(ms = 150): Promise<void> {
  const extra = getExtraLatency();
  return new Promise((resolve) => setTimeout(resolve, ms + extra));
}

// ---------------------------------------------------------------------------
// Real API Implementations
// ---------------------------------------------------------------------------

const realApi = {
  getHealth(): Promise<HealthReport> {
    return request<HealthReport>("GET", "/health");
  },

  getProducts(): Promise<ProductsResponse> {
    return request<ProductsResponse>("GET", "/products");
  },

  getProductById(productId: string): Promise<Product> {
    return request<Product>(
      "GET",
      `/products/${encodeURIComponent(productId)}`,
    );
  },

  addCartItem(input: AddCartItemInput): Promise<Cart> {
    // TODO(api-wire): BFF cart is session-based; consider cookie/header strategy
    return request<Cart>("POST", "/cart/items", input);
  },

  updateCartItem(itemId: string, input: UpdateCartItemInput): Promise<Cart> {
    return request<Cart>(
      "PATCH",
      `/cart/items/${encodeURIComponent(itemId)}`,
      input,
    );
  },

  removeCartItem(itemId: string): Promise<Cart> {
    return request<Cart>("DELETE", `/cart/items/${encodeURIComponent(itemId)}`);
  },

  getCart(): Promise<Cart> {
    // TODO(api-wire): BFF cart is session-based; consider cookie/header strategy
    return request<Cart>("GET", "/cart");
  },

  checkout(input: CheckoutInput): Promise<CheckoutResponse> {
    return request<CheckoutResponse>("POST", "/orders", input);
  },

  // One page, newest first; pass the previous page's nextCursor for the next.
  getOrders(cursor?: string): Promise<OrdersResponse> {
    const query = cursor ? `?cursor=${encodeURIComponent(cursor)}` : "";
    return request<OrdersResponse>("GET", `/orders${query}`);
  },

  // Session-scoped: the BFF resolves the caller from the `sid` cookie,
  // which same-origin fetch through the /api/bff proxy sends by default.
  getMyOrders(): Promise<OrdersResponse> {
    return request<OrdersResponse>("GET", "/orders?owner=session");
  },

  getOrderById(orderId: string): Promise<Order> {
    return request<Order>("GET", `/orders/${encodeURIComponent(orderId)}`);
  },

  // Reads Postgres directly in the BFF (bypasses its order cache).
  getOrderStatus(orderId: string): Promise<OrderStatusResponse> {
    return request<OrderStatusResponse>(
      "GET",
      `/orders/${encodeURIComponent(orderId)}/status`,
    );
  },

  register(input: RegisterRequest): Promise<AuthUser> {
    return request<AuthUser>("POST", "/auth/register", input);
  },

  login(input: LoginRequest): Promise<AuthUser> {
    return request<AuthUser>("POST", "/auth/login", input);
  },

  async logout(): Promise<void> {
    await request<null>("POST", "/auth/logout");
  },

  getMe(): Promise<MeResponse> {
    return request<MeResponse>("GET", "/me");
  },

  // Signed-in only (401 otherwise); the `auth` cookie rides the same-origin
  // /api/bff proxy like `sid`.
  getAccountOrders(): Promise<AccountOrdersResponse> {
    return request<AccountOrdersResponse>("GET", "/me/orders");
  },

  getHotStatus(): Promise<HotStatusResponse> {
    return request<HotStatusResponse>("GET", "/me/hot-status");
  },
};

// ---------------------------------------------------------------------------
// Public API Surface
//
// Automatically switches between mock and real implementations based on
// NEXT_PUBLIC_DEMO_MODE or localStorage override.
// ---------------------------------------------------------------------------

export const expressoApi = {
  getHealth(): Promise<HealthReport> {
    return isDemoMode() ? mockApi.getHealth() : realApi.getHealth();
  },

  getProducts(): Promise<ProductsResponse> {
    return isDemoMode() ? mockApi.getProducts() : realApi.getProducts();
  },

  getProductById(productId: string): Promise<Product> {
    return isDemoMode()
      ? mockApi.getProductById(productId)
      : realApi.getProductById(productId);
  },

  addCartItem(input: AddCartItemInput): Promise<Cart> {
    return isDemoMode()
      ? mockApi.addCartItem(input)
      : realApi.addCartItem(input);
  },

  updateCartItem(itemId: string, input: UpdateCartItemInput): Promise<Cart> {
    return isDemoMode()
      ? mockApi.updateCartItem(itemId, input)
      : realApi.updateCartItem(itemId, input);
  },

  removeCartItem(itemId: string): Promise<Cart> {
    return isDemoMode()
      ? mockApi.removeCartItem(itemId)
      : realApi.removeCartItem(itemId);
  },

  register(input: RegisterRequest): Promise<AuthUser> {
    return isDemoMode() ? mockApi.register(input) : realApi.register(input);
  },

  login(input: LoginRequest): Promise<AuthUser> {
    return isDemoMode() ? mockApi.login(input) : realApi.login(input);
  },

  logout(): Promise<void> {
    return isDemoMode() ? mockApi.logout() : realApi.logout();
  },

  getMe(): Promise<MeResponse> {
    return isDemoMode() ? mockApi.getMe() : realApi.getMe();
  },

  getAccountOrders(): Promise<AccountOrdersResponse> {
    return isDemoMode()
      ? mockApi.getAccountOrders()
      : realApi.getAccountOrders();
  },

  getHotStatus(): Promise<HotStatusResponse> {
    return isDemoMode() ? mockApi.getHotStatus() : realApi.getHotStatus();
  },

  getCart(): Promise<Cart> {
    return isDemoMode() ? mockApi.getCart() : realApi.getCart();
  },

  checkout(input: CheckoutInput): Promise<CheckoutResponse> {
    return isDemoMode() ? mockApi.checkout(input) : realApi.checkout(input);
  },

  getOrders(cursor?: string): Promise<OrdersResponse> {
    return isDemoMode() ? mockApi.getOrders(cursor) : realApi.getOrders(cursor);
  },

  getMyOrders(): Promise<OrdersResponse> {
    return isDemoMode() ? mockApi.getMyOrders() : realApi.getMyOrders();
  },

  getOrderById(orderId: string): Promise<Order> {
    return isDemoMode()
      ? mockApi.getOrderById(orderId)
      : realApi.getOrderById(orderId);
  },

  getOrderStatus(orderId: string): Promise<OrderStatusResponse> {
    return isDemoMode()
      ? mockApi.getOrderStatus(orderId)
      : realApi.getOrderStatus(orderId);
  },
};

// ---------------------------------------------------------------------------
// Utility: Format money for display
// ---------------------------------------------------------------------------

export function formatMoney(amountMinor: number, currency: string): string {
  return `${(amountMinor / 100).toFixed(2)} ${currency}`;
}
