import { expect, type Page, test } from "@playwright/test";
import { installCommerceApiMock, type Product } from "../fixtures/commerce-api";

const products: Product[] = [
  {
    productId: "prod_espresso",
    sku: "ESP-001",
    name: "Classic Espresso",
    description: "Rich, bold espresso made from premium beans.",
    category: "drink",
    price: { amountMinor: 350, currency: "EUR" },
  },
  {
    productId: "prod_cookie",
    sku: "COO-001",
    name: "Chocolate Chip Cookie",
    description: "A warm cookie for checkout confidence.",
    category: "food",
    price: { amountMinor: 300, currency: "EUR" },
  },
  {
    productId: "prod_mug",
    sku: "MUG-001",
    name: "Expresso Mug",
    description: "Ceramic mug for the engineering playground.",
    category: "accessory",
    price: { amountMinor: 1200, currency: "EUR" },
  },
];

function collectBrowserErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on("console", (message) => {
    if (
      message.type() === "error" &&
      !message.text().startsWith("Failed to load resource:")
    ) {
      errors.push(message.text());
    }
  });
  page.on("pageerror", (error) => {
    errors.push(error.message);
  });
  return errors;
}

async function installVisualizerMock(page: Page): Promise<void> {
  await page.route(/\/viz\/index\.html(\?.*)?$/, (route) =>
    route.fulfill({
      contentType: "text/html",
      body: "<!doctype html><html><body><main><h1>Visualizer Ready</h1><p>live · 3 items</p></main></body></html>",
    }),
  );
}

test("certifies catalog, cart CRUD, checkout, and my orders", async ({
  page,
}) => {
  const browserErrors = collectBrowserErrors(page);
  await installCommerceApiMock(page, { products });
  await installVisualizerMock(page);

  await page.goto("/");
  await expect(
    page.getByRole("heading", { name: "Catalog", exact: true }),
  ).toBeVisible();
  await expect(page.getByRole("tab", { name: /Drinks/ })).toBeVisible();
  await page.getByRole("tab", { name: /Food/ }).click();
  await expect(page.getByText("Chocolate Chip Cookie")).toBeVisible();
  await page.getByRole("tab", { name: /All/ }).click();

  await page
    .getByRole("button", { name: "View details for Classic Espresso" })
    .click();
  const dialog = page.getByRole("dialog", { name: "Classic Espresso" });
  await expect(dialog).toBeVisible();
  await dialog.getByRole("button", { name: /Add to Cart/ }).click();
  await expect(dialog).toBeHidden();

  const cartButton = page.getByRole("button", {
    name: "Shopping cart with 1 item",
    exact: true,
  });
  await expect(cartButton).toBeVisible();
  await cartButton.click();
  const cartDrawer = page.getByRole("dialog", { name: "Cart" });
  await expect(cartDrawer).toBeVisible();
  await cartDrawer.getByRole("button", { name: /Proceed to Checkout/ }).click();
  await expect(cartDrawer).toBeHidden();

  await expect(page.getByTestId("cart-checkout-panel")).toContainText(
    "Classic Espresso",
  );
  await page.getByRole("button", { name: "Place Order" }).click();

  await expect(page.getByTestId("home-orders")).toBeVisible();
  await expect(page.getByText("Order placed successfully")).toBeVisible();
  await expect(page.getByTestId("order-temperature")).toHaveText("Hot");
  await expect(
    page.getByRole("button", { name: "Start Preparing" }),
  ).toHaveCount(0);

  // Explicitly leave the order detail view, switch to another section, then
  // come back via the nav button — this must land on the Orders LIST, not
  // reopen the order that was just placed (regression coverage for the
  // selected-order-id state being lifted into page.tsx and properly reset).
  await page.getByRole("button", { name: /Back to orders/i }).click();
  await page
    .getByRole("navigation", { name: "Main" })
    .getByRole("button", { name: "Catalog" })
    .click();
  await page
    .getByRole("navigation", { name: "Main" })
    .getByRole("button", { name: "Orders" })
    .click();
  await expect(page.getByTestId("home-orders")).toBeVisible();
  await expect(
    page.getByRole("heading", { name: "Orders", exact: true }),
  ).toBeVisible();
  expect(browserErrors).toEqual([]);
});

test("keeps product mutation failures visible and out of console errors", async ({
  page,
}) => {
  const browserErrors = collectBrowserErrors(page);
  await installCommerceApiMock(page, { products, failAddToCart: true });
  await installVisualizerMock(page);

  await page.goto("/");
  await page
    .getByRole("button", { name: "Add Classic Espresso to cart" })
    .click();
  await expect(
    page.getByText("Could not add to cart. Please try again."),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Shopping cart with 0 items" }),
  ).toBeVisible();
  expect(browserErrors).toEqual([]);
});

test("certifies dialog focus restore, shell navigation, dashboard embeds, and visualizer embed", async ({
  page,
}) => {
  const browserErrors = collectBrowserErrors(page);
  await installCommerceApiMock(page, { products });
  await installVisualizerMock(page);
  await page.route("**/grafana/api/health", (route) =>
    route.fulfill({ json: { database: "ok" } }),
  );
  await page.route("**/grafana/api/dashboards/uid/*", (route) =>
    route.fulfill({
      json: { dashboard: { uid: route.request().url().split("/").pop() } },
    }),
  );
  await page.route("**/grafana/d/**", (route) =>
    route.fulfill({ contentType: "text/html", body: "<p>Dashboard ready</p>" }),
  );

  await page.goto("/");
  const viewButton = page.getByRole("button", {
    name: "View details for Classic Espresso",
  });
  await viewButton.click();
  await expect(
    page.getByRole("dialog", { name: "Classic Espresso" }),
  ).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(
    page.getByRole("dialog", { name: "Classic Espresso" }),
  ).toBeHidden();
  await expect(viewButton).toBeFocused();

  const cartButton = page.getByRole("button", {
    name: "Shopping cart with 0 items",
  });
  await cartButton.click();
  await expect(page.getByRole("dialog", { name: "Cart" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog", { name: "Cart" })).toBeHidden();
  await expect(cartButton).toBeFocused();

  await page
    .getByRole("navigation", { name: "Main" })
    .getByRole("button", { name: "Health" })
    .click();
  await expect(page.getByTestId("home-health")).toBeVisible();
  await expect(page.getByTestId("grafana-frame")).toHaveAttribute(
    "src",
    "/grafana/d/expresso-health?orgId=1&kiosk&theme=dark&refresh=10s",
  );

  // The visualizer stays mounted across tab switches.
  await expect(page.getByTestId("visualizer-embed")).toBeVisible();
  await expect(
    page
      .frameLocator('iframe[title="3D Visualizer - Hello Room"]')
      .getByText("Visualizer Ready"),
  ).toBeVisible();
  await expect(
    page.getByRole("link", { name: /Open Standalone/ }),
  ).toBeVisible();

  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole("button", { name: "Toggle menu" }).click();
  await page
    .getByRole("navigation", { name: "Mobile" })
    .getByRole("button", { name: "Load tests" })
    .click();
  await expect(page.getByTestId("home-load")).toBeVisible();
  await expect(page.getByTestId("grafana-frame")).toHaveAttribute(
    "src",
    "/grafana/d/expresso-load?orgId=1&kiosk&theme=dark&refresh=10s",
  );

  const unknownStatus = await page.evaluate(async () => {
    const response = await fetch("/api/bff/unhandled-fixture-probe");
    return response.status;
  });
  expect(unknownStatus).toBe(404);
  expect(browserErrors).toEqual([]);
});

test("keeps the same visualizer iframe DOM node across every section switch", async ({
  page,
}) => {
  await installCommerceApiMock(page, { products });
  await installVisualizerMock(page);
  await page.goto("/");

  const frame = page.locator('iframe[title="3D Visualizer - Hello Room"]');
  await expect(frame).toBeVisible();

  // Tag the live DOM node with a unique marker. If a section switch ever
  // remounts the visualizer, a fresh iframe element won't carry it.
  await frame.evaluate((el) => {
    (el as HTMLIFrameElement & { __identityMarker?: string }).__identityMarker =
      "same-iframe";
  });

  const nav = page.getByRole("navigation", { name: "Main" });
  for (const section of ["Orders", "Health", "Load tests", "Catalog"]) {
    await nav.getByRole("button", { name: section }).click();
    await expect(frame).toBeVisible();
    const marker = await frame.evaluate(
      (el) =>
        (el as HTMLIFrameElement & { __identityMarker?: string })
          .__identityMarker,
    );
    expect(marker, `iframe identity lost after switching to ${section}`).toBe(
      "same-iframe",
    );
  }
});

test("opens Catalog for retired tab bookmarks", async ({ page }) => {
  await installCommerceApiMock(page, { products });
  await installVisualizerMock(page);

  for (const tab of ["performance", "dev"]) {
    await page.goto(`/?tab=${tab}`);
    await expect(page.getByTestId("home-catalog")).toBeVisible();
  }
});

test("shows Grafana unavailable in both dashboard tabs when health returns 503", async ({
  page,
}) => {
  await installCommerceApiMock(page, { products });
  await installVisualizerMock(page);
  await page.route("**/grafana/api/health", (route) =>
    route.fulfill({ status: 503 }),
  );
  await page.route("**/grafana/api/dashboards/uid/*", (route) =>
    route.fulfill({
      json: { dashboard: { uid: route.request().url().split("/").pop() } },
    }),
  );

  for (const tab of ["health", "load"]) {
    await page.goto(`/?tab=${tab}`);
    const section = page.getByTestId(`home-${tab}`);
    const unavailable = section.getByTestId("grafana-unavailable");
    await expect(unavailable).toBeVisible();
    await expect(
      unavailable.getByRole("button", { name: "Retry" }),
    ).toBeVisible();
    await expect(section.getByTestId("grafana-frame")).toHaveCount(0);
  }
});
