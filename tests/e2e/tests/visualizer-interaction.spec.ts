import { readFile } from "node:fs/promises";
import path from "node:path";
import { expect, test, type Frame, type Page } from "@playwright/test";

const publicDir = path.resolve(__dirname, "../../../apps/visualizer-3d/public");
const product = {
  productId: "prod_viz_espresso",
  sku: "VIZ-ESP",
  name: "Visualizer Espresso",
  description: "Coffee for the visualizer interaction checks.",
  category: "drink",
  price: { amountMinor: 350, currency: "USD" },
};
const timestamp = "2026-09-14T12:00:00.000Z";

type StackCup = { orderId: string; state: string };

declare global {
  interface Window {
    __visualizerTest: {
      snapshot: () => StackCup[];
      maxCupCount: (durationMs: number) => Promise<number>;
      // latestActivityAt of every snapshot the scene rendered, in order.
      scenes: () => number[];
      simulateBurst: () => StackCup[];
      simulateDedupe: () => {
        baseline: string[];
        first: string[];
        replay: string[];
        reloaded: string[];
      };
    };
  }
}

// The app and Three.js modules are real. Only API responses are fixtures;
// scene inspection is appended to the served module, never production code.
async function installScene(
  page: Page,
  options: {
    cartStartsFilled?: boolean;
    // The scene data keeps the orders that existed at install, as a stream
    // that never delivers the next frame would.
    freezeScene?: boolean;
    // The scene data answers 503 until restoreScene() is called.
    sceneDown?: boolean;
    // The first stream request fails and the first poll waits for
    // releasePoll(), then answers with an older snapshot than the stream's.
    staleFirstPoll?: boolean;
    // With staleFirstPoll: the retried stream sends a frame whose products
    // is not a list.
    malformedStream?: boolean;
  } = {},
) {
  let streamRequests = 0;
  let pollRequests = 0;
  let releasePoll = () => {};
  const pollGate = new Promise<void>((resolve) => {
    releasePoll = resolve;
  });
  if (!options.staleFirstPoll) releasePoll();
  let sceneIsDown = Boolean(options.sceneDown);
  const restoreScene = () => {
    sceneIsDown = false;
  };
  let cartProduct: typeof product | null = options.cartStartsFilled
    ? product
    : null;
  const orders = [makeOrder("ord_before_load", product)];
  const sceneOrders = options.freezeScene ? [...orders] : orders;
  // Orders this test placed through the mocked checkout — what
  // GET /orders?owner=session returns, mirroring the BFF's session scope.
  const sessionOrderIds = new Set<string>();

  const scene = (latestActivityAt = Date.parse(timestamp)) => ({
    products: [{ ...product, status: "ok" }],
    recentOrders: sceneOrders.map((order) => ({
      ...order,
      vizStatus: "ok",
      lineCount: 1,
    })),
    orderAggregates: {
      totalCount: sceneOrders.length,
      olderCount: 20,
      temperatureCounts: { hot: sceneOrders.length, cold: 0 },
    },
    cart: null,
    latestActivityAt,
  });
  await page.addInitScript(() => localStorage.removeItem("expresso_demo_mode"));
  await page.route("**/viz/**", async (route) => {
    const name = new URL(route.request().url()).pathname.replace(
      /^\/viz\//,
      "",
    );
    let body = await readFile(path.join(publicDir, name), "utf8");
    if (name === "scene.js") body += inspectionScript;
    return route.fulfill({
      body,
      contentType: name.endsWith(".html")
        ? "text/html"
        : name.endsWith(".css")
          ? "text/css"
          : "text/javascript",
    });
  });
  await page.route("**/api/bff/**", async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const endpoint = url.pathname.replace(/^\/api\/bff/, "");
    const json = (body: unknown, status = 200) =>
      route.fulfill({ status, json: body });
    if (endpoint === "/health")
      return json({ status: "ok", checks: { db: "ok" } });
    if (endpoint === "/products") return json({ items: [product] });
    if (endpoint.startsWith("/visualization") && sceneIsDown)
      return json({ message: "Service Unavailable" }, 503);
    if (endpoint === "/visualization" && options.staleFirstPoll) {
      pollRequests += 1;
      if (pollRequests === 1) {
        await pollGate;
        return json({ scene: scene(1) });
      }
      return json({ scene: scene(3) });
    }
    if (endpoint === "/visualization")
      return json({ scene: scene(10 + sceneOrders.length) });
    if (endpoint === "/visualization/events") {
      streamRequests += 1;
      if (options.staleFirstPoll && streamRequests === 1)
        return json({ message: "Service Unavailable" }, 503);
      const frameScene = options.malformedStream
        ? { ...scene(99), products: {} }
        : options.staleFirstPoll
          ? scene(2)
          : scene(20 + sceneOrders.length);
      return route.fulfill({
        contentType: "text/event-stream",
        body: `data: ${JSON.stringify({ scene: frameScene })}\n\n`,
      });
    }
    if (endpoint === "/cart/items" && request.method() === "POST") {
      cartProduct = product;
    }
    if (endpoint === "/cart" || endpoint === "/cart/items") {
      return json({
        cartId: "cart_viz",
        updatedAt: timestamp,
        itemCount: cartProduct ? 1 : 0,
        total: cartProduct?.price ?? { amountMinor: 0, currency: "USD" },
        items: cartProduct
          ? [{ ...makeOrder("cart", cartProduct).lines[0], itemId: "line_viz" }]
          : [],
      });
    }
    if (endpoint === "/orders" && request.method() === "POST") {
      const order = makeOrder("ord_viz_placed", cartProduct!);
      orders.unshift(order);
      sessionOrderIds.add(order.orderId);
      cartProduct = null;
      return json({ ...order, cartId: "cart_viz" });
    }
    if (endpoint === "/orders") {
      const owners = url.searchParams.getAll("owner");
      if (owners.length === 0) return json({ items: orders });
      if (owners.length > 1 || owners[0] !== "session")
        return json({ message: 'owner must be "session" when present' }, 400);
      return json({
        items: orders.filter((o) => sessionOrderIds.has(o.orderId)),
      });
    }
    const order = orders.find((item) => endpoint === `/orders/${item.orderId}`);
    if (order) return json(order);
    return json({ message: "Unknown test endpoint" }, 404);
  });
  return { restoreScene, releasePoll };
}

function makeOrder(orderId: string, selected: typeof product) {
  return {
    orderId,
    customerName: null,
    temperature: "hot",
    coolsAt: timestamp,
    total: selected.price,
    placedAt: timestamp,
    updatedAt: timestamp,
    lines: [
      {
        productId: selected.productId,
        name: selected.name,
        quantity: 1,
        unitPrice: selected.price,
        lineTotal: selected.price,
      },
    ],
  };
}

async function sceneFrame(page: Page) {
  const iframe = await page.getByTestId("visualizer-iframe").elementHandle();
  const frame = await iframe!.contentFrame();
  await frame!.waitForFunction(() => Boolean(window.__visualizerTest));
  return frame!;
}

const snapshot = (frame: Frame) =>
  frame.evaluate(() => window.__visualizerTest.snapshot());

async function openScene(page: Page): Promise<Frame> {
  await page.goto("/");
  await expect(page.getByTestId("visualizer-status")).toHaveText("Ready");
  const frame = await sceneFrame(page);
  await expect(frame.locator("#status")).toContainText("live");
  return frame;
}

test("the embed reports Ready when the scene loads before the page hydrates", async ({
  page,
}) => {
  await installScene(page);
  // The scene's files answer at once; the page's own scripts arrive late, so
  // the iframe finishes loading before React can attach any listener.
  await page.route("**/_next/static/chunks/**", async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 3_000));
    await route.continue();
  });
  await page.goto("/");
  await expect(page.getByTestId("visualizer-status")).toHaveText("Ready", {
    timeout: 10_000,
  });
});

test("Reload visualizer returns the badge to Ready", async ({ page }) => {
  await installScene(page);
  await page.goto("/");
  const status = page.getByTestId("visualizer-status");
  await expect(status).toHaveText("Ready");
  await page.getByRole("button", { name: "Reload visualizer" }).click();
  await expect(status).toHaveText("Ready", { timeout: 5_000 });
});

test("the scene shows no cup while the cart holds one", async ({ page }) => {
  await installScene(page, { cartStartsFilled: true });
  const frame = await openScene(page);
  await expect(page.getByTestId("cart-checkout-panel")).toContainText(
    product.name,
  );
  expect(
    await frame.evaluate(() => window.__visualizerTest.maxCupCount(500)),
  ).toBe(0);
});

test("a placed order adds a cup only when the scene carries it", async ({
  page,
}) => {
  await installScene(page, { freezeScene: true });
  const frame = await openScene(page);
  await page
    .getByRole("button", { name: `Add ${product.name} to cart` })
    .click();
  await expect(
    page.getByRole("button", { name: "Place Order", exact: true }),
  ).toBeEnabled();
  await page.getByRole("button", { name: "Place Order", exact: true }).click();
  await expect(page.getByTestId("home-orders")).toBeVisible();
  await page.waitForTimeout(3_000);
  expect(await snapshot(frame)).toEqual([]);
});

test("the same order from a poll and the stream adds one cup", async ({
  page,
}) => {
  await installScene(page);
  const frame = await openScene(page);
  await page
    .getByRole("button", { name: `Add ${product.name} to cart` })
    .click();
  await expect(
    page.getByRole("button", { name: "Place Order", exact: true }),
  ).toBeEnabled();
  await page.getByRole("button", { name: "Place Order", exact: true }).click();
  // The mocked stream ends after one frame, so polling delivers the order.
  await expect
    .poll(async () => (await snapshot(frame)).map((cup) => cup.orderId), {
      timeout: 10_000,
    })
    .toEqual(["ord_viz_placed"]);
  const scenes = () => frame.evaluate(() => window.__visualizerTest.scenes());
  await expect
    .poll(scenes, { timeout: 10_000 })
    .toEqual(expect.arrayContaining([12, 22]));
  expect(await snapshot(frame)).toMatchObject([{ orderId: "ord_viz_placed" }]);
});

test("a snapshot seeds the baseline once and reconnects dedupe orders", async ({
  page,
}) => {
  await installScene(page);
  const frame = await openScene(page);
  expect(
    await frame.evaluate(() => window.__visualizerTest.simulateDedupe()),
  ).toEqual({ baseline: [], first: ["a"], replay: ["a"], reloaded: [] });
});

test("the scene is empty and says offline when the BFF is down on first load", async ({
  page,
}) => {
  const { restoreScene } = await installScene(page, { sceneDown: true });
  await page.goto("/");
  await expect(page.getByTestId("visualizer-status")).toHaveText("Ready");
  const frame = await sceneFrame(page);
  await expect(frame.locator("#status")).toHaveText("offline");
  await expect(frame.locator("#sample-scene")).toHaveCount(0);
  expect(await snapshot(frame)).toEqual([]);

  // The first real snapshot seeds the baseline without adding cups.
  restoreScene();
  await expect(frame.locator("#status")).toContainText("live", {
    timeout: 10_000,
  });
  await page.waitForTimeout(500);
  expect(await snapshot(frame)).toEqual([]);
});

test("a poll that finishes after the stream took over is not rendered", async ({
  page,
}) => {
  const { releasePoll } = await installScene(page, { staleFirstPoll: true });
  await page.goto("/");
  await expect(page.getByTestId("visualizer-status")).toHaveText("Ready");
  const frame = await sceneFrame(page);
  const scenes = () => frame.evaluate(() => window.__visualizerTest.scenes());
  // The stream retries after 5 s and delivers snapshot 2.
  await expect.poll(scenes, { timeout: 10_000 }).toContain(2);
  releasePoll();
  await page.waitForTimeout(3_000);
  const seen = await scenes();
  expect(seen.slice(seen.indexOf(2))).not.toContain(1);
});

test("a malformed stream frame neither renders nor drops the poll in flight", async ({
  page,
}) => {
  let streams = 0;
  page.on("request", (request) => {
    if (new URL(request.url()).pathname === "/api/bff/visualization/events")
      streams += 1;
  });
  const { releasePoll } = await installScene(page, {
    staleFirstPoll: true,
    malformedStream: true,
  });
  await page.goto("/");
  await expect(page.getByTestId("visualizer-status")).toHaveText("Ready");
  const frame = await sceneFrame(page);
  const scenes = () => frame.evaluate(() => window.__visualizerTest.scenes());
  // The retried stream (after 5 s) sends the malformed frame.
  await expect.poll(() => streams, { timeout: 10_000 }).toBeGreaterThan(1);
  await page.waitForTimeout(500);
  releasePoll();
  await expect.poll(scenes, { timeout: 3_000 }).toContain(1);
  expect(await scenes()).not.toContain(99);
});

test("a stream that ends starts polling", async ({ page }) => {
  let polls = 0;
  page.on("request", (request) => {
    if (new URL(request.url()).pathname === "/api/bff/visualization")
      polls += 1;
  });
  await installScene(page);
  await openScene(page);
  const before = polls;
  await expect.poll(() => polls, { timeout: 3_000 }).toBeGreaterThan(before);
});

test("a burst of more than ten new orders adds a cup for each without dropping any", async ({
  page,
}) => {
  await installScene(page);
  const frame = await openScene(page);
  const cups = await frame.evaluate(() =>
    window.__visualizerTest.simulateBurst(),
  );
  expect(cups.map((cup) => cup.orderId)).toEqual(
    Array.from({ length: 30 }, (_, index) => `stack-${index}`),
  );
  expect(cups.every((cup) => cup.state === "landed")).toBe(true);
});

const inspectionScript = `
const renderedScenes = [];
{
  const handleScene = stackRenderer.handleScene;
  stackRenderer.handleScene = (sceneData) => {
    renderedScenes.push(sceneData?.latestActivityAt);
    return handleScene(sceneData);
  };
}
window.__visualizerTest = {
  scenes: () => [...renderedScenes],
  async maxCupCount(durationMs) {
    const end = performance.now() + durationMs;
    let maxCount = 0;
    do {
      maxCount = Math.max(maxCount, stackGroup.userData.stackCups.length);
      await new Promise(resolve => requestAnimationFrame(resolve));
    } while (performance.now() < end);
    return maxCount;
  },
  simulateDedupe() {
    const ids = (group) => group.userData.stackCups.map(cup => cup.orderId);
    const snapshotWith = (...orderIds) => ({ recentOrders: orderIds.map(orderId => ({ orderId })) });
    const group = new THREE.Group();
    const stack = createStackRenderer({ stackGroup: group });
    stack.handleScene(snapshotWith('old'));
    stack.tick(0);
    const baseline = ids(group);
    stack.handleScene(snapshotWith('a', 'old'));
    stack.tick(200);
    const first = ids(group);
    stack.handleScene(snapshotWith('a', 'old'));
    stack.tick(400);
    const replay = ids(group);
    const fresh = new THREE.Group();
    const reloaded = createStackRenderer({ stackGroup: fresh });
    reloaded.handleScene(snapshotWith('a', 'old'));
    reloaded.tick(0);
    reloaded.tick(200);
    return { baseline, first, replay, reloaded: ids(fresh) };
  },
  snapshot: () => stackGroup.userData.stackCups,
  simulateBurst() {
    const group = new THREE.Group();
    const stack = createStackRenderer({ stackGroup: group });
    stack.handleScene({ recentOrders: [] });
    for (let batch = 0; batch < 3; batch++) {
      stack.handleScene({ recentOrders: Array.from({ length: 10 }, (_, index) =>
        ({ orderId: 'stack-' + (batch * 10 + 9 - index) })) });
    }
    for (let now = 0; now <= 5000; now += 16) stack.tick(now);
    return group.userData.stackCups;
  },
};
`;
