// browser-purchase scenario — the browser-driven mirror of
// http-purchase.ts. Same journey (add product, place order, land on the
// order it created), but exercised through a real Chromium tab against the
// web app instead of raw HTTP calls against the BFF.
//
// Web app UI shape (apps/web/app/page.tsx), as of this scenario's authoring:
//   - The catalog and the cart/checkout panel render on the same page (`/`),
//     side by side — no cart drawer to open, no /checkout route.
//   - Checkout is a single "Place Order" submit with no shipping form
//     (mirrors http-purchase.ts's empty-body POST /orders).
//   - Placing an order flips the page to the Orders section and selects the
//     new order, which fetches it from the BFF and renders it — that render
//     is this scenario's order-persisted check; there is no /orders/:id
//     route to navigate to separately.
//   - The 3D visualizer panel is always mounted regardless of section, so
//     its status badge can be read right after checkout.
//
// Metrics: k6/browser tests emit no http_req_* metrics (no k6/http calls
// happen here), so `checks` is the only signal — see
// purchaseFlowBrowserThresholds in config/thresholds.ts. `passed` (both the
// HTML badge and the JSON summary field) still comes out correct, since it's
// driven by the `checks` threshold result. The JSON summary's own
// `errorRate` field is a known exception — it defaults a missing
// http_req_failed to 1 (100%), not 0 — see tests/performance/k6/README.md.
//
// Locator note: this k6/browser version's Locator API has no .first()/.nth()
// and always requires a single DOM match. The page-level selector methods
// (page.click/textContent/waitForSelector) default to `strict: false` and
// explicitly act on the first match when a selector resolves to several
// elements (e.g. one "product-add-button" per catalog card) — used here on
// purpose instead of page.locator().

// Steps mirror http-purchase.ts's groups as `// step:` markers (k6 0.54's
// group() does not accept async callbacks) and share its outcome checks;
// HTTP status checks stay http-only.

import { browser } from "k6/browser";
import { check } from "k6";
import { BASE_URL } from "../../config/env";
import { percentileFor, summaryTrendStatsFor } from "../../config/percentiles";
import { purchaseFlowBrowserThresholds } from "../../config/thresholds";
import { loadOptions } from "../../support/load";
import { buildSummaryOutputs, type ReportMeta } from "../../support/report";

// @types/k6 doesn't declare k6's global `console`; needed for the [DATA]
// harvest protocol.
declare const console: { log: (message: string) => void };

// Load shape (executor, VUs, iterations or duration) comes from
// loadOptions(): PUNCH_LOAD_* variables, or `k6 run --config` JSON (the
// job's baseline or a preset) when PUNCH_LOAD=config. Spread it first so
// thresholds and tags stay. Exporting a scenario here would override it.
// Its config scenario must set options.browser.type.
export const options = {
  ...loadOptions({ browser: true }),
  summaryTrendStats: summaryTrendStatsFor("browser"),
  thresholds: purchaseFlowBrowserThresholds,
  tags: { suite: "mini-commerce-browser-purchase" },
};

export default async function () {
  const page = await browser.newPage();

  try {
    // step: catalog: browse
    await page.goto(BASE_URL, { waitUntil: "networkidle" });
    // Caught, so an empty or broken catalog records a failed check instead
    // of throwing before the check runs.
    const catalogReady = await page
      .waitForSelector('[data-testid="product-add-button"]', {
        state: "visible",
      })
      .then(
        () => true,
        () => false,
      );
    const addButtons = catalogReady
      ? await page.$$('[data-testid="product-add-button"]')
      : [];
    check(addButtons, {
      "catalog has items": (b) => b.length > 0,
    });
    if (!catalogReady) return;

    // step: cart: add item
    const label = await page.getAttribute(
      '[data-testid="product-add-button"]',
      "aria-label",
    );
    const productName = label?.replace(/^Add /, "").replace(/ to cart$/, "");
    await page.click('[data-testid="product-add-button"]');

    // step: cart: view
    await page.waitForSelector(
      '[data-testid="cart-checkout-panel"] button[type="submit"]',
      { state: "visible" },
    );
    const panelText = await page.textContent(
      '[data-testid="cart-checkout-panel"]',
    );
    check(panelText, {
      "cart contains added item": (t) =>
        typeof t === "string" && !!productName && t.includes(productName),
    });

    // step: checkout
    await page.click(
      '[data-testid="cart-checkout-panel"] button[type="submit"]',
    );
    await page.waitForSelector('[data-testid="home-orders"]', {
      state: "visible",
      timeout: 10000,
    });
    const orderIdText = await page.textContent(
      '[data-testid="home-orders"] p.font-mono',
    );
    check(orderIdText, {
      "checkout returns orderId": (t) =>
        typeof t === "string" && t.trim().length > 0,
    });
    // k6's browser module can't read the checkout response, so the "orders"
    // dataset row comes from the rendered order id (written by Punch only
    // with --produce orders).
    const renderedOrderId = orderIdText?.trim();
    if (renderedOrderId) console.log(`[DATA orders] ${renderedOrderId}`);

    // step: visualization: order sphere present
    // The badge reads Loading → Ready (or Error / Not Configured). Ready
    // means the scene's renderer started inside the iframe; it does not show
    // that the order feed is live. Poll up to 10 s.
    let vizStatus: string | null = null;
    for (let i = 0; i < 40 && vizStatus !== "Ready"; i++) {
      vizStatus = await page.textContent('[data-testid="visualizer-status"]');
      if (vizStatus !== "Ready") await page.waitForTimeout(250);
    }
    check(vizStatus, {
      "visualizer ok after order": (t) => t === "Ready",
    });
  } finally {
    await page.close();
  }
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function handleSummary(data: any) {
  const meta: ReportMeta = {
    title: "Mini-Commerce Purchase Flow (Browser)",
    testType: "browser-purchase",
    channel: "browser",
    percentile: percentileFor("browser"),
    targetUrl: BASE_URL,
  };
  return buildSummaryOutputs(
    data,
    meta,
    "/scripts/reports/browser-purchase-report.html",
    "/scripts/reports/browser-purchase-summary.json",
  );
}
