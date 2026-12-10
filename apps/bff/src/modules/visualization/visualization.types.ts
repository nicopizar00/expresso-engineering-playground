// Wire-format types for the visualization data API.
// Kept here until they migrate to packages/contracts.

import type { Money, OrderTemperature } from "@mini-commerce/shared-types";

// ---------------------------------------------------------------------------
// Semantic contract (EOC-2) — BFF owns meaning, visualizer owns representation.
// ---------------------------------------------------------------------------

export type VisualizationItemStatus = "ok" | "warn" | "error" | "idle";

interface SceneAssetRef {
  readonly url: string;
  readonly format: string;
}

type SceneAssetParams = Readonly<Record<string, number>>;

export interface SceneProduct {
  readonly productId: string;
  readonly name: string;
  readonly category: string;
  readonly price: Money;
  readonly status: VisualizationItemStatus;
  readonly asset?: SceneAssetRef;
  readonly assetConfig?: SceneAssetParams;
}

export interface SceneOrder {
  readonly orderId: string;
  readonly customerName: string | null;
  readonly temperature: OrderTemperature;
  // When the order turns cold; lets the visualizer stop steam on time.
  readonly coolsAt: string;
  readonly vizStatus: VisualizationItemStatus;
  readonly total: Money;
  readonly lineCount: number;
  readonly placedAt: string;
  readonly updatedAt: string;
}

export interface OrderAggregates {
  readonly totalCount: number;
  readonly olderCount: number;
  readonly temperatureCounts: Readonly<Record<OrderTemperature, number>>;
}

export interface SceneCart {
  readonly itemCount: number;
  readonly total: Money;
  readonly updatedAt: number;
  readonly asset?: SceneAssetRef;
  readonly assetConfig?: SceneAssetParams;
}

export interface VisualizationScene {
  readonly products: ReadonlyArray<SceneProduct>;
  readonly recentOrders: ReadonlyArray<SceneOrder>;
  readonly orderAggregates: OrderAggregates;
  readonly cart: SceneCart | null;
  readonly latestActivityAt: number;
}

export interface VisualizationDataResponse {
  readonly scene: VisualizationScene;
}
