import { Injectable } from "@nestjs/common";
import type { OrderTemperature } from "@mini-commerce/shared-types";
import { AssetsService } from "../assets/assets.service";
import type { AssetModelRef, AssetParams } from "../assets/assets.types";
import { CatalogService } from "../catalog/catalog.service";
import type { Product } from "../catalog/catalog.types";
import { OrdersService } from "../orders/orders.service";
import type { Order } from "../orders/orders.types";
import type {
  OrderAggregates,
  SceneCart,
  SceneOrder,
  SceneProduct,
  VisualizationDataResponse,
  VisualizationItemStatus,
  VisualizationScene,
} from "./visualization.types";

// EOC-2: cap on the number of orders the BFF surfaces individually. Anything
// beyond this window collapses into `orderAggregates.olderCount` so the
// visualizer's permanent geometry stays bounded as history grows.
const RECENT_ORDER_WINDOW = 10;

function emptyTemperatureCounts(): Record<OrderTemperature, number> {
  return { hot: 0, cold: 0 };
}

// A hot order is a fresh, live event; a cold one is settled history.
function orderVizStatus(
  temperature: OrderTemperature,
): VisualizationItemStatus {
  return temperature === "hot" ? "ok" : "idle";
}

// ---------------------------------------------------------------------------
// Scene builders — EOC-2 typed shape. The visualizer chooses meshes, colors,
// and positions; the BFF only describes meaning.
// ---------------------------------------------------------------------------

function toSceneProduct(
  product: Product,
  config: AssetParams | null,
  model: AssetModelRef | null,
): SceneProduct {
  return {
    productId: product.productId,
    name: product.name,
    category: product.category,
    price: product.price,
    status: "ok",
    ...(model
      ? { asset: { url: model.assetUrl, format: model.assetFormat } }
      : {}),
    ...(config ? { assetConfig: config } : {}),
  };
}

// coolsAt lets the visualizer stop a counter cup's steam on time while the
// stream is quiet: snapshots only follow domain events, never the clock.
function toSceneOrder(order: Order): SceneOrder {
  return {
    orderId: order.orderId,
    customerName: order.customerName,
    temperature: order.temperature,
    coolsAt: order.coolsAt,
    vizStatus: orderVizStatus(order.temperature),
    total: order.total,
    lineCount: order.lines.length,
    placedAt: order.placedAt,
    updatedAt: order.updatedAt,
  };
}

function aggregateOrders(orders: ReadonlyArray<Order>): OrderAggregates {
  const counts = emptyTemperatureCounts();
  for (const o of orders) {
    counts[o.temperature] += 1;
  }
  const recentCount = Math.min(orders.length, RECENT_ORDER_WINDOW);
  return {
    totalCount: orders.length,
    olderCount: orders.length - recentCount,
    temperatureCounts: counts,
  };
}

function maxOrderUpdatedAt(orders: ReadonlyArray<Order>): number {
  let max = 0;
  for (const o of orders) {
    const t = Date.parse(o.updatedAt);
    if (Number.isFinite(t) && t > max) max = t;
  }
  return max;
}

@Injectable()
export class VisualizationService {
  constructor(
    private readonly catalog: CatalogService,
    private readonly orders: OrdersService,
    private readonly assets: AssetsService,
  ) {}

  list(): VisualizationDataResponse {
    return { scene: this.buildScene() };
  }

  // EOC-2 typed semantic scene. Each source is independent: a thrown read
  // from one source leaves the other intact.
  //
  // `scene.cart` is always null. The cart became session-scoped (cart/
  // session evolution) and this poll/SSE-driven service has no request
  // context to resolve a session from. CUP-004/CUP-005 (canonical scene
  // projection, foreground hero) define what eventually replaces it; there
  // is no cart-derived scene item until then.
  private buildScene(): VisualizationScene {
    let products: SceneProduct[] = [];
    try {
      products = this.catalog
        .list()
        .items.map((p) =>
          toSceneProduct(
            p,
            this.assets.getConfig(p.category),
            this.assets.getPrimaryModel(p.category),
          ),
        );
    } catch {
      products = [];
    }

    let allOrders: ReadonlyArray<Order> = [];
    try {
      allOrders = this.orders.listAll();
    } catch {
      allOrders = [];
    }
    // TODO(next-steps/orders-scaling): sorts every order on every frame, by
    // updatedAt, so it cannot reuse the cache's placedAt order.
    const sortedOrders = [...allOrders].sort(
      (a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt),
    );
    const recentOrders = sortedOrders
      .slice(0, RECENT_ORDER_WINDOW)
      .map(toSceneOrder);
    const orderAggregates = aggregateOrders(sortedOrders);
    const ordersLatest = maxOrderUpdatedAt(sortedOrders);

    const cart: SceneCart | null = null;

    return {
      products,
      recentOrders,
      orderAggregates,
      cart,
      latestActivityAt: ordersLatest,
    };
  }
}
