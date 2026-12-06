import { expect, test, type Page } from "@playwright/test";

// Demo Mode runs on the in-browser mock, so no BFF route mocks are needed.
test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem("expresso_demo_mode", "true");
  });
});

function nav(page: Page, name: string) {
  return page
    .getByRole("navigation", { name: "Main" })
    .getByRole("button", { name });
}

async function pickScenario(page: Page, label: string) {
  await nav(page, "API").click();
  await page.getByRole("button", { name: new RegExp(`^${label}`) }).click();
}

test.describe("Demo Guide scenarios", () => {
  test("each scenario shows as soon as it is picked", async ({ page }) => {
    await page.goto("/");
    await expect(page.getByTestId("product-add-button").first()).toBeVisible();

    await pickScenario(page, "Empty State");
    await nav(page, "Catalog").click();
    await expect(page.getByText("No products available").first()).toBeVisible();

    await pickScenario(page, "API Error");
    await nav(page, "Catalog").click();
    await expect(page.getByRole("alert").first()).toBeVisible();

    await pickScenario(page, "Cart Filled");
    await expect(
      page.getByRole("button", {
        name: "Shopping cart with 1 item",
        exact: true,
      }),
    ).toBeVisible();

    await pickScenario(page, "Happy Path");
    await nav(page, "Catalog").click();
    await expect(page.getByTestId("product-add-button").first()).toBeVisible();
  });
});

test.describe("Demo Mode data", () => {
  const addCup = (page: Page) =>
    page.getByRole("button", {
      name: "Add Cup of Coffee to cart",
      exact: true,
    });

  test("shows the live product", async ({ page }) => {
    await page.goto("/");
    await expect(addCup(page)).toBeVisible();
    await expect(page.getByTestId("product-add-button")).toHaveCount(1);
    await expect(page.getByText("1.80 EUR").first()).toBeVisible();
  });

  test("a second Add explains the one-cup rule", async ({ page }) => {
    await page.goto("/");
    const cartButton = page.getByRole("button", {
      name: "Shopping cart with 1 item",
      exact: true,
    });
    await addCup(page).click();
    await expect(cartButton).toBeVisible();
    await expect(addCup(page)).toBeEnabled();
    await addCup(page).click();
    await expect(
      page.getByText(
        "Your cart already holds a cup. Place the order before adding another.",
      ),
    ).toBeVisible();
    await expect(cartButton).toBeVisible();
  });
});
