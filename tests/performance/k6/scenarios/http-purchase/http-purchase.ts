// Purchase-flow scenario — the one repository-owned perf job.
//
// Mirrors the web app exactly: it never calls GET /products/:id
// because the web catalog grid adds to cart straight from the list, with
// no product-detail fetch.
//
// Cart isolation:
//   The BFF keys the in-process cart by session (the `sid` cookie, minted
//   on first cart/checkout call). k6 gives each VU its own cookie jar, so
//   concurrent VUs each land on a distinct session/cart — raising vus does
//   not race a shared cart.
//
// Load shape:
//   From loadOptions() (see below). With no load input k6 runs its default
//   single iteration; `--baseline` runs the job's baseline. A fixed op count
//   is environment independent, unlike a constant-vus soak whose throughput
//   (and therefore op count) varies with how fast the target environment is.
//
// Coverage:
//   GET  /products    — browse/search the grid
//   POST /cart/items          — add first product to cart
//   GET  /cart                — view cart (mirrors CartDrawer)
//   POST /orders            — place order
//   GET  /orders/:id          — verify order persisted
//                               (emits `[DATA orders] <orderId>`)
//   GET  /visualization  — verify order sphere reaches the embedded visualizer

import http from "k6/http";
import { check, group, sleep } from "k6";
import { url } from "../../config/env";
import { percentileFor, summaryTrendStatsFor } from "../../config/percentiles";
import { purchaseFlowThresholds } from "../../config/thresholds";
import { loadOptions } from "../../support/load";
import { buildSummaryOutputs, type ReportMeta } from "../../support/report";

// @types/k6 doesn't declare k6's global `console`; needed for the [DATA]
// harvest protocol.
declare const console: { log: (message: string) => void };

// Load shape (executor, VUs, iterations or duration) comes from
// loadOptions(): PUNCH_LOAD_* variables, or `k6 run --config` JSON (the
// job's baseline or a preset) when PUNCH_LOAD=config. Spread it first so
// thresholds and tags stay. Exporting a scenario here would override it.
export const options = {
  ...loadOptions(),
  summaryTrendStats: summaryTrendStatsFor("http"),
  thresholds: purchaseFlowThresholds,
  tags: { suite: "mini-commerce-http-purchase" },
};

const JSON_HEADERS = { "Content-Type": "application/json" };

export default function () {
  let productId: string | undefined;
  let orderId: string | undefined;
  let cartId: string | undefined;

  group("catalog: browse", () => {
    const res = http.get(url("/products"));
    const ok = check(res, {
      "catalog 200": (r) => r.status === 200,
      "catalog has items": (r) => {
        try {
          const items = r.json("items");
          return Array.isArray(items) && items.length > 0;
        } catch {
          return false;
        }
      },
    });
    if (ok) {
      try {
        const items = res.json("items") as Array<{ productId: string }>;
        productId = items[0]?.productId;
      } catch {
        productId = undefined;
      }
    }
  });

  group("cart: add item", () => {
    const res = http.post(
      url("/cart/items"),
      JSON.stringify({ productId, quantity: 1 }),
      { headers: JSON_HEADERS },
    );
    check(res, { "cart add 201": (r) => r.status === 201 });
    cartId = res.json("cartId") as string | undefined;
  });

  group("cart: view", () => {
    const res = http.get(url("/cart"));
    check(res, {
      "cart 200": (r) => r.status === 200,
      "cart contains added item": (r) => {
        try {
          const items = r.json("items") as Array<{ productId: string }>;
          return (
            Array.isArray(items) &&
            items.some((item) => item.productId === productId)
          );
        } catch {
          return false;
        }
      },
    });
  });

  group("checkout", () => {
    // Echoes back the reservation cartId minted by "cart: add item" — the
    // BFF now requires it and rejects a mismatch/missing id with 409.
    const res = http.post(url("/orders"), JSON.stringify({ cartId }), {
      headers: JSON_HEADERS,
    });
    const ok = check(res, {
      "checkout 201": (r) => r.status === 201,
      "checkout returns orderId": (r) => {
        try {
          return typeof r.json("orderId") === "string";
        } catch {
          return false;
        }
      },
    });
    if (ok) {
      orderId = res.json("orderId") as string;
    }
  });

  group("orders: verify persisted order", () => {
    if (!orderId) return;
    const res = http.get(url(`/orders/${orderId}`));
    const persisted = check(res, {
      "order 200": (r) => r.status === 200,
      "order id matches": (r) => {
        try {
          return r.json("orderId") === orderId;
        } catch {
          return false;
        }
      },
    });
    // Punch writes this to the "orders" dataset only when the run opts in
    // with --produce orders (spec.data in the job YAML).
    if (persisted) console.log(`[DATA orders] ${orderId}`);
  });

  group("visualization: order sphere present", () => {
    if (!orderId) return;
    const res = http.get(url("/visualization"));
    check(res, {
      "visualization 200": (r) => r.status === 200,
      // The scene lists the 10 most recently updated orders; this VU's
      // order is among them right after its own checkout.
      "visualizer ok after order": (r) => {
        try {
          const recent = r.json("scene.recentOrders") as Array<{
            orderId: string;
          }>;
          return (
            Array.isArray(recent) && recent.some((o) => o.orderId === orderId)
          );
        } catch {
          return false;
        }
      },
    });
  });

  sleep(1);
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function handleSummary(data: any) {
  const meta: ReportMeta = {
    title: "Mini-Commerce Purchase Flow",
    testType: "http-purchase",
    channel: "http",
    percentile: percentileFor("http"),
    targetUrl: url(""),
  };
  return buildSummaryOutputs(
    data,
    meta,
    "/scripts/reports/http-purchase-report.html",
    "/scripts/reports/http-purchase-summary.json",
  );
}
