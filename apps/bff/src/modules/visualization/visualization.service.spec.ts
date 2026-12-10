import { describe, expect, it, vi } from "vitest";
import type { Product } from "../catalog/catalog.types";
import type { Order } from "../orders/orders.types";
import { VisualizationService } from "./visualization.service";

const VALID_TEMPERATURES = new Set(["hot", "cold"]);

const PRODUCTS: Product[] = [
  {
    productId: "prod_espresso",
    sku: "SKU-ESP-01",
    name: "Espresso",
    description: "Single shot.",
    category: "drink",
    price: { amountMinor: 180, currency: "EUR" },
  },
  {
    productId: "prod_backpack",
    sku: "SKU-BPK-01",
    name: "Backpack",
    description: "Canvas backpack.",
    category: "accessory",
    price: { amountMinor: 4500, currency: "EUR" },
  },
];

const ORDERS: Order[] = [
  {
    orderId: "ord_demo",
    customerName: "Demo Customer",
    owner: null,
    temperature: "hot",
    coolsAt: "2026-05-14T12:05:00.000Z",
    lines: [
      {
        productId: "prod_espresso",
        name: "Espresso",
        quantity: 2,
        unitPrice: { amountMinor: 180, currency: "EUR" },
        lineTotal: { amountMinor: 360, currency: "EUR" },
      },
    ],
    total: { amountMinor: 360, currency: "EUR" },
    placedAt: "2026-05-14T12:00:00.000Z",
    updatedAt: "2026-05-14T12:00:00.000Z",
  },
];

function makeSvc({
  products = PRODUCTS,
  orders = ORDERS,
  assetConfig = null,
  assetModel = null,
}: {
  products?: Product[] | (() => never);
  orders?: Order[] | (() => never);
  assetConfig?: Record<string, number> | null;
  assetModel?: { assetUrl: string; assetFormat: string } | null;
} = {}) {
  const catalog = {
    list:
      typeof products === "function"
        ? vi.fn().mockImplementation(products)
        : vi.fn().mockReturnValue({ items: products }),
  };
  const ordersService = {
    listAll:
      typeof orders === "function"
        ? vi.fn().mockImplementation(orders)
        : vi.fn().mockReturnValue(orders),
  };
  const assets = {
    getConfig: vi.fn().mockReturnValue(assetConfig),
    getPrimaryModel: vi.fn().mockReturnValue(assetModel),
  };
  return new VisualizationService(
    catalog as any,
    ordersService as any,
    assets as any,
  );
}

describe("VisualizationService", () => {
  describe("scene (semantic contract)", () => {
    it("returns the scene and nothing else", () => {
      const response = makeSvc().list();
      expect(Object.keys(response)).toEqual(["scene"]);
      expect(response.scene).toBeDefined();
      expect(response.scene.products).toBeInstanceOf(Array);
      expect(response.scene.recentOrders).toBeInstanceOf(Array);
      expect(response.scene.orderAggregates).toBeDefined();
      expect(typeof response.scene.latestActivityAt).toBe("number");
    });

    it("scene.products carries one entry per catalog product, status ok", () => {
      const { scene } = makeSvc().list();
      expect(scene.products).toHaveLength(2);
      const espresso = scene.products.find(
        (p) => p.productId === "prod_espresso",
      );
      const backpack = scene.products.find(
        (p) => p.productId === "prod_backpack",
      );
      expect(espresso?.status).toBe("ok");
      expect(backpack?.status).toBe("ok");
      expect(espresso?.price).toEqual({ amountMinor: 180, currency: "EUR" });
    });

    it("scene.products attaches typed asset + assetConfig when AssetsService provides them", () => {
      const params = { bodyH: 0.36 };
      const model = { assetUrl: "/viz/models/cup.glb", assetFormat: "glb" };
      const { scene } = makeSvc({
        assetConfig: params,
        assetModel: model,
      }).list();
      const espresso = scene.products.find(
        (p) => p.productId === "prod_espresso",
      );
      expect(espresso?.asset).toEqual({
        url: "/viz/models/cup.glb",
        format: "glb",
      });
      expect(espresso?.assetConfig).toEqual(params);
    });

    it("scene.products omits asset and assetConfig when none are registered", () => {
      const { scene } = makeSvc().list();
      const espresso = scene.products.find(
        (p) => p.productId === "prod_espresso",
      );
      expect(espresso?.asset).toBeUndefined();
      expect(espresso?.assetConfig).toBeUndefined();
    });

    it("scene.recentOrders carries SceneOrder entries with vizStatus mapping", () => {
      const { scene } = makeSvc().list();
      expect(scene.recentOrders).toHaveLength(1);
      const ord = scene.recentOrders[0];
      expect(ord.orderId).toBe("ord_demo");
      expect(VALID_TEMPERATURES.has(ord.temperature)).toBe(true);
      expect(ord).not.toHaveProperty("status");
      expect(ord.vizStatus).toBe("ok"); // hot → ok
      expect(ord.lineCount).toBe(1);
    });

    it("scene.recentOrders carries each order's coolsAt deadline", () => {
      const { scene } = makeSvc().list();
      expect(scene.recentOrders[0].coolsAt).toBe("2026-05-14T12:05:00.000Z");
    });

    it("scene.recentOrders maps a cold order to vizStatus idle", () => {
      const cold: Order = { ...ORDERS[0], temperature: "cold" };
      const { scene } = makeSvc({ orders: [cold] }).list();
      expect(scene.recentOrders[0].vizStatus).toBe("idle");
    });

    it("scene.recentOrders is capped at the RECENT_ORDER_WINDOW (10) most recent by updatedAt", () => {
      const many: Order[] = Array.from({ length: 14 }, (_, i) => ({
        ...ORDERS[0],
        orderId: `ord_${String(i).padStart(2, "0")}`,
        updatedAt: new Date(2026, 0, i + 1).toISOString(),
      }));
      const { scene } = makeSvc({ orders: many }).list();
      expect(scene.recentOrders).toHaveLength(10);
      // Newest first.
      expect(scene.recentOrders[0].orderId).toBe("ord_13");
      expect(scene.recentOrders[9].orderId).toBe("ord_04");
    });

    it("scene.orderAggregates math: totalCount + olderCount + temperatureCounts", () => {
      const orders: Order[] = [
        { ...ORDERS[0], orderId: "ord_a", temperature: "hot" },
        { ...ORDERS[0], orderId: "ord_b", temperature: "cold" },
        { ...ORDERS[0], orderId: "ord_c", temperature: "cold" },
      ];
      const { scene } = makeSvc({ orders }).list();
      expect(scene.orderAggregates.totalCount).toBe(3);
      expect(scene.orderAggregates.olderCount).toBe(0);
      expect(scene.orderAggregates.temperatureCounts).toEqual({
        hot: 1,
        cold: 2,
      });
    });

    it("scene.orderAggregates.olderCount accounts for orders beyond the recent window", () => {
      const many: Order[] = Array.from({ length: 14 }, (_, i) => ({
        ...ORDERS[0],
        orderId: `ord_${i}`,
        updatedAt: new Date(2026, 0, i + 1).toISOString(),
      }));
      const { scene } = makeSvc({ orders: many }).list();
      expect(scene.orderAggregates.totalCount).toBe(14);
      expect(scene.orderAggregates.olderCount).toBe(4);
    });

    it("scene.cart is always null — the cart is session-scoped and this service has no request context", () => {
      const { scene } = makeSvc().list();
      expect(scene.cart).toBeNull();
    });

    it("scene.latestActivityAt is the newest order updatedAt", () => {
      const { scene } = makeSvc().list();
      expect(scene.latestActivityAt).toBe(Date.parse(ORDERS[0].updatedAt));
    });

    it("scene survives catalog throwing (returns empty products)", () => {
      const svc = makeSvc({
        products: () => {
          throw new Error("catalog down");
        },
      });
      const { scene } = svc.list();
      expect(scene.products).toEqual([]);
      expect(scene.recentOrders.length).toBeGreaterThan(0);
    });

    it("scene survives orders throwing (returns empty recent + zeroed aggregates)", () => {
      const svc = makeSvc({
        orders: () => {
          throw new Error("orders down");
        },
      });
      const { scene } = svc.list();
      expect(scene.recentOrders).toEqual([]);
      expect(scene.orderAggregates).toEqual({
        totalCount: 0,
        olderCount: 0,
        temperatureCounts: { hot: 0, cold: 0 },
      });
      expect(scene.products.length).toBeGreaterThan(0);
    });
  });
});
