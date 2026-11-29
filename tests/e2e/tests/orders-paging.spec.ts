import { expect, test, type Page } from "@playwright/test";
import {
  installCommerceApiMock,
  makeOrder,
  type Product,
} from "../fixtures/commerce-api";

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
const DAY = 24 * 60 * 60 * 1000;

// 30 cold orders, one second apart, so the newest 25 fill page 1.
const seedOrders = Array.from({ length: 30 }, (_, i) =>
  makeOrder(
    `ord_${String(101 + i)}`,
    new Date(Date.now() - DAY + i * 1000).toISOString(),
  ),
);

async function openAllOrders(page: Page) {
  await page.goto("/");
  await page
    .getByRole("navigation", { name: "Main" })
    .getByRole("button", { name: "Orders" })
    .click();
  await page
    .getByRole("tablist", { name: "Order scope" })
    .getByRole("tab", { name: "All orders" })
    .click();
  await expect(page.getByTestId("orders-list")).toHaveAttribute(
    "data-scope",
    "all",
  );
}

test.describe("All orders paging", () => {
  test("shows 25 orders, then Load more appends the rest without repeats", async ({
    page,
  }) => {
    await installCommerceApiMock(page, { products, seedOrders });
    await openAllOrders(page);

    const rows = page.getByTestId("orders-list").getByTestId("order-row");
    const loadMore = page.getByRole("button", { name: "Load more" });
    await expect(rows).toHaveCount(25);
    await expect(rows.first()).toHaveAttribute("data-order-id", "ord_130");

    await loadMore.click();
    await expect(rows).toHaveCount(30);
    await expect(loadMore).toBeHidden();

    const ids = await rows.evaluateAll((els) =>
      els.map((el) => el.getAttribute("data-order-id")),
    );
    expect(new Set(ids).size).toBe(30);
    expect(ids.at(-1)).toBe("ord_101");
  });
});
