import { expect, test, type Page } from "@playwright/test";
import { installCommerceApiMock, type Product } from "../fixtures/commerce-api";

const products: Product[] = [
  {
    productId: "prod_espresso_001",
    sku: "ESP-001",
    name: "Classic Espresso",
    description: "Rich, bold single-shot espresso.",
    category: "drink",
    price: { amountMinor: 350, currency: "USD" },
  },
];

test.use({ viewport: { width: 1280, height: 720 } });

function nav(page: Page, name: string) {
  return page
    .getByRole("navigation", { name: "Main" })
    .getByRole("button", { name });
}

test.describe("catalog copy and header controls", () => {
  test.beforeEach(async ({ page }) => {
    await installCommerceApiMock(page, { products });
    await page.goto("/");
  });

  test("counts read as singular for one product and one item", async ({
    page,
  }) => {
    const catalog = page.getByTestId("home-catalog");
    await expect(catalog.getByText("1 product", { exact: true })).toBeVisible();
    await page
      .getByRole("button", { name: "Add Classic Espresso to cart" })
      .click();
    await expect(
      page.getByTestId("cart-checkout-panel").getByText("1 item", {
        exact: true,
      }),
    ).toBeVisible();
  });

  test("empty categories name the category", async ({ page }) => {
    const tabs = page.getByRole("tablist", {
      name: "Filter products by category",
    });
    await tabs.getByRole("tab", { name: /^Food/ }).click();
    await expect(page.getByText("No food available")).toBeVisible();
    await expect(
      page.getByText("The catalog has no food right now."),
    ).toBeVisible();
    await tabs.getByRole("tab", { name: /^Accessories/ }).click();
    await expect(page.getByText("No accessories available")).toBeVisible();
  });

  test("Sign in fits on one line at desktop width", async ({ page }) => {
    const box = await page.getByTestId("account-signin").boundingBox();
    expect(box).not.toBeNull();
    expect(box!.height).toBeLessThan(36);
    expect(box!.width).toBeGreaterThan(40);
  });

  test("the API card adds the catalog product without loading products first", async ({
    page,
  }) => {
    await nav(page, "API").click();
    const card = page.locator("div", {
      has: page.getByRole("heading", { name: "Cart - Add Item" }),
    });
    await expect(card.getByRole("combobox").last()).toHaveValue(
      "prod_espresso_001",
    );
    await page.getByRole("button", { name: "POST /cart/items" }).click();
    // The card shows the created line, not a 404.
    await expect(card.locator("pre").last()).toContainText('"itemId"');
  });

  test("Browse Products closes the empty cart and shows the catalog", async ({
    page,
  }) => {
    await nav(page, "Orders").click();
    await page
      .getByRole("button", { name: /Shopping cart with \d+ items?/ })
      .click();
    const drawer = page.getByRole("dialog", { name: "Cart" });
    await drawer.getByRole("link", { name: "Browse Products" }).click();
    await expect(drawer).toBeHidden();
    await expect(page.getByTestId("home-catalog")).toBeVisible();
  });
});
