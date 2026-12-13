import { readFile } from "node:fs/promises";
import path from "node:path";
import { expect, test, type Page } from "@playwright/test";

const publicDir = path.resolve(__dirname, "../../../apps/visualizer-3d/public");

declare global {
  interface Window {
    __productCupTest: {
      motion: () => Promise<{
        rotationDelta: number;
        puffPositions: number[];
        steamVisible: boolean;
        steamIsSibling: boolean;
      }>;
      viewport: () => {
        aspect: number;
        canvasSize: number[];
      };
      framing: () => {
        cupBounds: number[];
        steamBounds: number[];
      };
    };
  }
}

test.beforeEach(async ({ page }) => {
  await page.route("**/viz/**", async (route) => {
    const name = new URL(route.request().url()).pathname.replace(
      /^\/viz\//,
      "",
    );
    let body = await readFile(path.join(publicDir, name), "utf8");
    if (name === "product.js") body += inspectionScript;
    await route.fulfill({
      body,
      contentType: name.endsWith(".html") ? "text/html" : "text/javascript",
    });
  });
});

async function openProduct(page: Page) {
  await page.goto("/viz/product.html");
  await page.waitForFunction(() => Boolean(window.__productCupTest));
}

test.describe("with motion enabled", () => {
  test.use({ contextOptions: { reducedMotion: "no-preference" } });

  test("the espresso spins at 0.48 rad/s while its sibling steam rises", async ({
    page,
  }) => {
    await openProduct(page);
    const motion = await page.evaluate(() => window.__productCupTest.motion());
    expect(motion.rotationDelta).toBeGreaterThanOrEqual(0.38);
    expect(motion.rotationDelta).toBeLessThanOrEqual(0.58);
    expect(motion.steamVisible).toBe(true);
    expect(motion.steamIsSibling).toBe(true);
    expect(new Set(motion.puffPositions).size).toBeGreaterThan(1);
  });
});

test("reduced motion stops the spin and keeps the steam moving", async ({
  page,
}) => {
  await openProduct(page);
  const motion = await page.evaluate(() => window.__productCupTest.motion());
  expect(motion.rotationDelta).toBe(0);
  expect(motion.steamVisible).toBe(true);
  expect(new Set(motion.puffPositions).size).toBeGreaterThan(1);
});

test("the full cup rotation and steam cycle fit at 4:3 and 16:9", async ({
  page,
}) => {
  await page.setViewportSize({ width: 400, height: 300 });
  await openProduct(page);
  for (const { width, height } of [
    { width: 400, height: 300 },
    { width: 480, height: 270 },
  ]) {
    await page.setViewportSize({ width, height });
    await expect
      .poll(() =>
        page.evaluate(() => window.__productCupTest.viewport().aspect),
      )
      .toBeCloseTo(width / height);
    const { canvasSize } = await page.evaluate(() =>
      window.__productCupTest.viewport(),
    );
    expect(canvasSize).toEqual([width, height]);
    const framing = await page.evaluate(() =>
      window.__productCupTest.framing(),
    );
    for (const [object, bounds] of Object.entries(framing)) {
      for (const coordinate of bounds) {
        const label = `${object} at ${width}x${height}`;
        expect(coordinate, label).toBeGreaterThanOrEqual(-0.9);
        expect(coordinate, label).toBeLessThanOrEqual(0.9);
      }
    }
  }
});

const drink = {
  productId: "prod_catalog_espresso",
  sku: "CAT-ESP",
  name: "Catalog Espresso",
  description: "A hot espresso.",
  category: "drink",
  price: { amountMinor: 350, currency: "USD" },
};
const food = {
  productId: "prod_catalog_croissant",
  sku: "CAT-CRO",
  name: "Catalog Croissant",
  description: "A butter croissant.",
  category: "food",
  price: { amountMinor: 450, currency: "USD" },
};
const products = [drink, food];

const detailsButton = (page: Page) =>
  page.getByRole("button", { name: `View details for ${drink.name}` });
const productCard = (page: Page, name: string) =>
  page.getByRole("article").filter({
    has: page.getByRole("heading", { name, exact: true }),
  });

test.describe("storefront catalog", () => {
  test.beforeEach(async ({ page }) => {
    const scene = () => ({
      products: products.map((product) => ({ ...product, status: "ok" })),
      recentOrders: [],
      orderAggregates: {
        totalCount: 0,
        olderCount: 0,
        temperatureCounts: { hot: 0, cold: 0 },
      },
      cart: null,
      latestActivityAt: Date.now(),
    });
    await page.addInitScript(() =>
      localStorage.removeItem("expresso_demo_mode"),
    );
    await page.route("**/api/bff/**", async (route) => {
      const endpoint = new URL(route.request().url()).pathname.replace(
        /^\/api\/bff/,
        "",
      );
      const json = (body: unknown, status = 200) =>
        route.fulfill({ status, json: body });
      if (endpoint === "/health")
        return json({ status: "ok", checks: { db: "ok" } });
      if (endpoint === "/products") return json({ items: products });
      if (endpoint === "/visualization") return json({ scene: scene() });
      if (endpoint === "/visualization/events") {
        return route.fulfill({
          contentType: "text/event-stream",
          body: `data: ${JSON.stringify({ scene: scene() })}\n\n`,
        });
      }
      if (endpoint === "/cart") {
        return json({
          cartId: "cart_catalog",
          updatedAt: new Date().toISOString(),
          itemCount: 0,
          total: { amountMinor: 0, currency: "USD" },
          items: [],
        });
      }
      if (endpoint === "/orders") return json({ items: [], nextCursor: null });
      return json({ message: "Unknown test endpoint" }, 404);
    });
  });

  test("the drink card swaps its icon for the cup once ready", async ({
    page,
  }) => {
    let releaseShowcase!: () => void;
    const showcaseGate = new Promise<void>((resolve) => {
      releaseShowcase = resolve;
    });
    await page.route("**/viz/product.html", async (route) => {
      await showcaseGate;
      await route.fallback();
    });
    const card = productCard(page, drink.name);
    const icon = card.getByTestId("product-visual-icon");
    const cup = card.getByTestId("product-cup-iframe");

    try {
      await page.goto("/", { waitUntil: "domcontentloaded" });
      await expect(icon).toBeVisible();
      await expect(cup).toBeAttached();
      await expect(cup).toBeHidden();
    } finally {
      releaseShowcase();
    }
    await expect(cup).toBeVisible();
    await expect(icon).toBeHidden();
    const badge = await card.getByText("Drink", { exact: true }).boundingBox();
    const visual = await detailsButton(page).boundingBox();
    expect(Math.abs(badge!.x - visual!.x)).toBeLessThanOrEqual(16);
  });

  test("the food card shows only its icon", async ({ page }) => {
    await page.goto("/");
    const card = productCard(page, food.name);
    await expect(card.getByTestId("product-visual-icon")).toBeVisible();
    await expect(card.getByTestId("product-cup-iframe")).toHaveCount(0);
  });

  test("the drink card keeps its icon when the showcase fails", async ({
    page,
  }) => {
    let notFoundErrors = 0;
    page.on("console", (message) => {
      if (message.type() === "error" && /\b404\b/.test(message.text())) {
        notFoundErrors++;
      }
    });
    let missingShowcaseRequests = 0;
    await page.route("**/viz/product.html", async (route) => {
      await route.fulfill({
        status: 404,
        contentType: "text/plain",
        body: "Missing",
      });
      missingShowcaseRequests++;
    });
    await page.goto("/");
    const card = productCard(page, drink.name);
    const icon = card.getByTestId("product-visual-icon");
    const cup = card.getByTestId("product-cup-iframe");
    await expect(icon).toBeVisible();
    await expect(cup).toBeAttached();
    await expect.poll(() => missingShowcaseRequests).toBeGreaterThan(0);

    await page.waitForTimeout(12_500);
    await expect(cup).toHaveCount(0);
    await expect(icon).toBeVisible();
    const errorsAtTimeout = notFoundErrors;
    await page.waitForTimeout(2_000);
    expect(notFoundErrors).toBe(errorsAtTimeout);
    expect(notFoundErrors).toBeLessThanOrEqual(2);
  });

  test("clicking the cup opens the quick view", async ({ page }) => {
    await page.goto("/");
    const card = productCard(page, drink.name);
    await expect(card.getByTestId("product-cup-iframe")).toBeVisible();
    await detailsButton(page).click();
    const dialog = page.getByRole("dialog", { name: drink.name });
    await expect(dialog).toBeVisible();
    await expect(dialog.getByTestId("product-cup-iframe")).toBeVisible();
  });

  test("the quick view releases its 3D context on close", async ({ page }) => {
    const contextWarnings: string[] = [];
    page.on("console", (message) => {
      if (/Too many active WebGL contexts/.test(message.text())) {
        contextWarnings.push(message.text());
      }
    });
    await page.goto("/");
    const dialog = page.getByRole("dialog", { name: drink.name });
    const cups = page.getByTestId("product-cup-iframe");
    for (let openCount = 0; openCount < 20; openCount++) {
      await detailsButton(page).click();
      await expect(dialog.getByTestId("product-cup-iframe")).toBeVisible();
      await dialog.getByRole("button", { name: "Close" }).click();
      await expect(dialog).toHaveCount(0);
    }
    await expect(cups).toHaveCount(1);
    expect(contextWarnings).toEqual([]);
  });
});

const inspectionScript = `
import { STEAM_CFG } from "./objects/steam.js";

function sweepProjectedBounds(group, sampleCount, setPose) {
  const min = new THREE.Vector3(Infinity, Infinity, Infinity);
  const max = new THREE.Vector3(-Infinity, -Infinity, -Infinity);
  const vertex = new THREE.Vector3();
  for (let sample = 0; sample < sampleCount; sample++) {
    setPose(sample / sampleCount);
    group.updateWorldMatrix(true, true);
    group.traverse(mesh => {
      if (!mesh.isMesh) return;
      const positions = mesh.geometry.getAttribute("position");
      for (let index = 0; index < positions.count; index++) {
        vertex.fromBufferAttribute(positions, index)
          .applyMatrix4(mesh.matrixWorld)
          .project(camera);
        min.min(vertex);
        max.max(vertex);
      }
    });
  }
  return [min.x, min.y, max.x, max.y];
}

window.__productCupTest = {
  motion() {
    return new Promise(resolve => {
      requestAnimationFrame(start => {
        const initialRotation = cup.rotation.y;
        const puffPositions = [steam.children[0].position.y];
        let rotationDelta;
        function sample(now) {
          const elapsed = now - start;
          puffPositions.push(steam.children[0].position.y);
          if (elapsed >= 1000 && rotationDelta === undefined) {
            rotationDelta = cup.rotation.y - initialRotation;
          }
          // Sampling the full cycle captures changes even when the endpoints match.
          if (elapsed < 1600) {
            requestAnimationFrame(sample);
          } else {
            resolve({
              rotationDelta,
              puffPositions,
              steamVisible: steam.visible,
              steamIsSibling: steam.parent !== cup && steam.parent === cup.parent,
            });
          }
        }
        requestAnimationFrame(sample);
      });
    });
  },
  viewport() {
    return {
      aspect: camera.aspect,
      canvasSize: [renderer.domElement.clientWidth, renderer.domElement.clientHeight],
    };
  },
  framing() {
    camera.updateMatrixWorld();
    // The sweeps run synchronously between frames.
    const initialRotation = cup.rotation.y;
    const cupBounds = sweepProjectedBounds(cup, 32, phase => {
      cup.rotation.y = phase * 2 * Math.PI;
    });
    cup.rotation.y = initialRotation;
    const steamBounds = sweepProjectedBounds(steam, STEAM_CFG.steps * 4, phase => {
      animateSteam(steam, phase * STEAM_CFG.periodMs);
    });
    return { cupBounds, steamBounds };
  },
};
`;
