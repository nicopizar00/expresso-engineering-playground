import { expect, test, type Page } from "@playwright/test";
import { installCommerceApiMock, type Product } from "../fixtures/commerce-api";
import {
  expectInViewport,
  expectNoHorizontalOverflow,
} from "../fixtures/visual-ui";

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

type Box = { x: number; y: number; width: number; height: number };

type LayoutCase = {
  width: number;
  height: number;
  mobile: boolean;
  scene: "band" | "rail";
  strip: "stacked" | "side";
  addInView: boolean;
};

// The scene stays on screen at Add and the page never scrolls, at every
// width (docs/superpowers/specs/2026-11-29-uat-r9-stage-narrow-layout-design.md).
const cases: LayoutCase[] = [
  {
    width: 390,
    height: 844,
    mobile: true,
    scene: "band",
    strip: "stacked",
    addInView: true,
  },
  {
    width: 844,
    height: 390,
    mobile: true,
    scene: "rail",
    strip: "stacked",
    addInView: false,
  },
  {
    width: 768,
    height: 1024,
    mobile: false,
    scene: "rail",
    strip: "stacked",
    addInView: true,
  },
  {
    width: 1024,
    height: 768,
    mobile: false,
    scene: "rail",
    strip: "stacked",
    addInView: true,
  },
  {
    width: 1280,
    height: 720,
    mobile: false,
    scene: "rail",
    strip: "side",
    addInView: true,
  },
  {
    width: 1440,
    height: 900,
    mobile: false,
    scene: "rail",
    strip: "side",
    addInView: true,
  },
];

async function installMocks(page: Page): Promise<void> {
  await installCommerceApiMock(page, { products });
  await page.route(/\/viz\/index\.html(\?.*)?$/, (route) =>
    route.fulfill({
      body: '<!doctype html><html><body style="margin:0"><canvas width="320" height="180"></canvas></body></html>',
      contentType: "text/html",
      status: 200,
    }),
  );
}

async function box(page: Page, selector: string): Promise<Box> {
  const found = await page.locator(selector).boundingBox();
  expect(found, `${selector} must be rendered`).not.toBeNull();
  return found!;
}

for (const c of cases) {
  test.describe(`homepage stage at ${c.width} x ${c.height}`, () => {
    test.use({
      viewport: { width: c.width, height: c.height },
      isMobile: c.mobile,
      hasTouch: c.mobile,
    });

    test(`${c.scene} scene, ${c.strip} strip, Add keeps the scene on screen`, async ({
      page,
    }) => {
      await installMocks(page);
      await page.goto("/");
      const add = page.getByRole("button", {
        name: "Add Classic Espresso to cart",
      });
      await expect(add).toBeVisible();

      const pageScroll = await page.evaluate(() => ({
        scrollHeight: document.documentElement.scrollHeight,
        innerHeight: window.innerHeight,
      }));
      expect(
        pageScroll.scrollHeight,
        "the page itself must not scroll",
      ).toBeLessThanOrEqual(pageScroll.innerHeight + 1);
      await expectNoHorizontalOverflow(page);

      const catalog = await box(page, '[data-testid="home-catalog"]');
      const cart = await box(page, 'aside[aria-label="Cart and checkout"]');
      const scene = await box(page, 'section[aria-label="3D order counter"]');

      expect(
        catalog.width,
        "a product card needs 280 px",
      ).toBeGreaterThanOrEqual(280);
      expect(
        cart.x + cart.width,
        "the cart panel must not be clipped",
      ).toBeLessThanOrEqual(c.width + 1);

      if (c.scene === "band") {
        expect(scene.y + scene.height).toBeLessThanOrEqual(catalog.y + 1);
      } else {
        expect(scene.x).toBeGreaterThanOrEqual(catalog.x + catalog.width - 1);
        expect(scene.x).toBeGreaterThanOrEqual(cart.x + cart.width - 1);
      }

      if (c.strip === "stacked") {
        expect(cart.y).toBeGreaterThanOrEqual(catalog.y + catalog.height - 1);
      } else {
        expect(cart.x).toBeGreaterThanOrEqual(catalog.x + catalog.width - 1);
      }

      if (c.addInView) {
        await expect(add).toBeInViewport({ ratio: 1 });
      }

      await add.click();
      await expect(
        page.getByRole("button", { name: /Shopping cart with 1 items?/ }),
      ).toBeVisible();
      await expectInViewport(
        page.locator('section[aria-label="3D order counter"] iframe'),
      );
    });
  });
}

test.describe("Proceed to Checkout on a phone", () => {
  test.use({
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
  });

  // From Orders the panel mounts again after the switch; from Catalog it is
  // already mounted, and the drawer hands focus back to the cart button as
  // it closes, so the reveal has to run after that.
  for (const from of ["Orders", "Catalog"] as const) {
    test(`from ${from}, brings Place Order into view and focuses the checkout panel`, async ({
      page,
    }) => {
      await installMocks(page);
      await page.goto("/");
      await page
        .getByRole("button", { name: "Add Classic Espresso to cart" })
        .click();

      if (from === "Orders") {
        await page.getByRole("button", { name: "Toggle menu" }).click();
        await page
          .getByRole("navigation", { name: "Mobile" })
          .getByRole("button", { name: "Orders" })
          .click();
        await expect(page.getByTestId("home-orders")).toBeVisible();
      }

      await page
        .getByRole("button", { name: /Shopping cart with 1 items?/ })
        .click();
      const drawer = page.getByRole("dialog", { name: "Cart" });
      await drawer.getByRole("button", { name: "Proceed to Checkout" }).click();

      await expect(drawer).toBeHidden();
      await expect(page.locator("#checkout")).toBeFocused();
      await expect(
        page.getByRole("button", { name: "Place Order" }),
      ).toBeInViewport();
    });
  }
});

test.describe("other sections on a phone", () => {
  test.use({
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
  });

  for (const [name, testId] of [
    ["Orders", "home-orders"],
    ["Performance", "home-performance"],
    ["API", "home-dev"],
  ] as const) {
    test(`${name} fits the width under the scene band`, async ({ page }) => {
      await installMocks(page);
      await page.goto("/");
      await page.getByRole("button", { name: "Toggle menu" }).click();
      await page
        .getByRole("navigation", { name: "Mobile" })
        .getByRole("button", { name })
        .click();
      const section = page.getByTestId(testId);
      await expect(section).toBeVisible();

      const size = await section.evaluate((el) => ({
        scrollWidth: el.scrollWidth,
        clientWidth: el.clientWidth,
      }));
      expect(
        size.scrollWidth,
        `${name} must not overflow sideways`,
      ).toBeLessThanOrEqual(size.clientWidth + 1);
      await expectNoHorizontalOverflow(page);
      const scene = await box(page, 'section[aria-label="3D order counter"]');
      const content = await section.boundingBox();
      expect(scene.y + scene.height).toBeLessThanOrEqual(content!.y + 1);
    });
  }
});
