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
const secondProduct = {
  ...product,
  productId: "prod_viz_tall",
  name: "Tall Coffee",
};
const timestamp = "2026-09-14T12:00:00.000Z";

type Snapshot = {
  camera: { position: number[]; quaternion: number[]; fov: number };
  hero: null | {
    uuid: string;
    productId: string;
    rotation: number;
    z: number;
    distance: number;
    parts: number;
    height: number;
    bounds: { left: number; right: number; bottom: number; top: number };
  };
  rain: Array<{
    id: string;
    state: string;
    x: number;
    y: number;
    z: number;
    height: number;
  }>;
};

declare global {
  interface Window {
    __visualizerTest: {
      snapshot: () => Snapshot;
      // latestActivityAt of every snapshot the scene rendered, in order.
      scenes: () => number[];
      simulateBurst: (count: number) => {
        seen: string[];
        floor: Array<{ id: string; state: string }>;
      };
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
    failCheckout?: boolean;
    delayScene?: boolean;
    delayAdd?: boolean;
    checkoutProduct?: typeof product;
    // The scene data keeps the orders that existed at install, as a stream
    // that never delivers the next frame would.
    freezeScene?: boolean;
    // The scene data answers 503 until restoreScene() is called.
    sceneDown?: boolean;
    // After a successful checkout, GET /cart never answers.
    holdCartRefetch?: boolean;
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
  let cartRefetchHangs = false;
  let sceneIsDown = Boolean(options.sceneDown);
  const restoreScene = () => {
    sceneIsDown = false;
  };
  let cartProduct: typeof product | null = null;
  const orders = [makeOrder("ord_before_load", product)];
  const sceneOrders = options.freezeScene ? [...orders] : orders;
  // Orders this test placed through the mocked checkout — what
  // GET /orders?owner=session returns, mirroring the BFF's session scope.
  const sessionOrderIds = new Set<string>();
  let releaseScene = () => {};
  const sceneGate = new Promise<void>((resolve) => {
    releaseScene = resolve;
  });
  if (!options.delayScene) releaseScene();
  let releaseAdd = () => {};
  const addGate = new Promise<void>((resolve) => {
    releaseAdd = resolve;
  });
  if (!options.delayAdd) releaseAdd();

  const scene = (latestActivityAt = Date.parse(timestamp)) => ({
    products: [
      { ...product, status: "ok" },
      { ...secondProduct, status: "ok", assetConfig: { bodyH: 0.42 } },
    ],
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
    if (name === "config.js")
      return route.fulfill({ contentType: "text/javascript", body: "" });
    if (name === "scene.js") await sceneGate;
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
    if (endpoint === "/products")
      return json({ items: [product, secondProduct] });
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
    if (endpoint === "/visualization") return json({ scene: scene() });
    if (endpoint === "/visualization/events") {
      streamRequests += 1;
      if (options.staleFirstPoll && streamRequests === 1)
        return json({ message: "Service Unavailable" }, 503);
      const frameScene = options.malformedStream
        ? { ...scene(99), products: {} }
        : options.staleFirstPoll
          ? scene(2)
          : scene();
      return route.fulfill({
        contentType: "text/event-stream",
        body: `data: ${JSON.stringify({ scene: frameScene })}\n\n`,
      });
    }
    if (endpoint === "/cart/items" && request.method() === "POST") {
      await addGate;
      cartProduct =
        request.postDataJSON().productId === secondProduct.productId
          ? secondProduct
          : product;
    }
    if (endpoint === "/cart" && cartRefetchHangs) {
      await new Promise(() => {});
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
      if (options.failCheckout)
        return json({ message: "Checkout conflict" }, 409);
      const order = makeOrder(
        "ord_viz_placed",
        options.checkoutProduct ?? cartProduct!,
      );
      orders.unshift(order);
      sessionOrderIds.add(order.orderId);
      cartProduct = null;
      cartRefetchHangs = Boolean(options.holdCartRefetch);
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
  return { releaseScene, releaseAdd, restoreScene, releasePoll };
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

// Same-origin parent → iframe messages, as the Web App sends them.
async function postToVisualizer(page: Page, message: unknown) {
  await page.evaluate((data) => {
    document
      .querySelector<HTMLIFrameElement>('[data-testid="visualizer-iframe"]')!
      .contentWindow!.postMessage(data, window.location.origin);
  }, message);
}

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

for (const width of [1440, 1024]) {
  test(`the selected cup stands still in frame and leaves on checkout while the cart refetch hangs at ${width}px`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 900 });
    await installScene(page, { holdCartRefetch: true });
    let frame = await openScene(page);
    const initial = await snapshot(frame);
    expect(initial.hero).toBeNull();
    expect(initial.rain).toEqual([]);

    await page
      .getByRole("button", { name: `Add ${product.name} to cart` })
      .click();
    await expect
      .poll(async () => (await snapshot(frame)).hero?.productId)
      .toBe(product.productId);
    const selected = (await snapshot(frame)).hero!;
    expect(selected.parts).toBe(4);
    await page.waitForTimeout(500);
    const still = (await snapshot(frame)).hero!;
    expect(still.uuid).toBe(selected.uuid);
    expect(still.rotation).toBe(selected.rotation);
    expect(still.z).toBe(selected.z);
    expect(still.bounds.left).toBeGreaterThan(-1);
    expect(still.bounds.right).toBeLessThan(1);
    expect(still.bounds.bottom).toBeGreaterThan(-1);
    expect(still.bounds.top).toBeLessThan(1);

    const canvas = page
      .frameLocator('[data-testid="visualizer-iframe"]')
      .locator("canvas");
    const box = (await canvas.boundingBox())!;
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await page.mouse.move(
      box.x + box.width / 2 + 60,
      box.y + box.height / 2 - 50,
      { steps: 8 },
    );
    await page.mouse.up();
    await page.mouse.wheel(0, 400);
    expect((await snapshot(frame)).camera).toEqual(initial.camera);
    await page.screenshot({ path: test.info().outputPath("selected.png") });

    // The cart refetch never answers; the cup goes anyway.
    await page
      .getByRole("button", { name: "Place Order", exact: true })
      .click();
    await expect(page.getByTestId("home-orders")).toBeVisible();
    await expect.poll(async () => (await snapshot(frame)).hero).toBeNull();
    expect((await snapshot(frame)).camera).toEqual(initial.camera);
    await page.screenshot({ path: test.info().outputPath("placed.png") });

    // A reloaded scene neither brings the cup back nor rains old orders.
    await page.getByRole("button", { name: "Reload visualizer" }).click();
    await expect(page.getByTestId("visualizer-status")).toHaveText("Ready");
    frame = await sceneFrame(page);
    await expect(frame.locator("#status")).toContainText("live");
    await page.waitForTimeout(500);
    expect((await snapshot(frame)).hero).toBeNull();
    expect((await snapshot(frame)).rain).toEqual([]);
  });
}

test("a selection that still carries a phase shows the cup", async ({
  page,
}) => {
  await installScene(page);
  const frame = await openScene(page);
  await postToVisualizer(page, {
    type: "expresso:visualizer-selection",
    selection: {
      productId: product.productId,
      product: { ...product, status: "ok" },
      phase: "selected",
    },
  });
  await expect
    .poll(async () => (await snapshot(frame)).hero?.productId)
    .toBe(product.productId);
});

test("a selection that is not a drink shows no cup", async ({ page }) => {
  await installScene(page);
  const frame = await openScene(page);
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await postToVisualizer(page, {
    type: "expresso:visualizer-selection",
    selection: {
      productId: "prod_viz_bagel",
      product: {
        productId: "prod_viz_bagel",
        name: "Bagel",
        category: "food",
        status: "ok",
      },
      // An old web build still sends a phase; it must not matter.
      phase: "selected",
    },
  });
  await page.waitForTimeout(500);
  expect((await snapshot(frame)).hero).toBeNull();
  expect(errors).toEqual([]);
});

test("selection made before the iframe loads is replayed and keeps catalog geometry overrides", async ({
  page,
}) => {
  const { releaseScene } = await installScene(page, { delayScene: true });
  await page.goto("/", { waitUntil: "domcontentloaded" });
  await page
    .getByRole("button", { name: `Add ${secondProduct.name} to cart` })
    .click();
  await expect(page.getByTestId("cart-checkout-panel")).toContainText(
    secondProduct.name,
  );
  releaseScene();
  const frame = await sceneFrame(page);
  await expect
    .poll(async () => (await snapshot(frame)).hero?.productId)
    .toBe(secondProduct.productId);
  await expect
    .poll(async () => (await snapshot(frame)).hero!.height)
    .toBeGreaterThan(0.7);
});

test("failed checkout keeps the selected cup", async ({ page }) => {
  await installScene(page, { failCheckout: true });
  await page.goto("/");
  const frame = await sceneFrame(page);
  await page
    .getByRole("button", { name: `Add ${product.name} to cart` })
    .click();
  await expect
    .poll(async () => (await snapshot(frame)).hero?.productId)
    .toBe(product.productId);
  const before = (await snapshot(frame)).hero!;
  await page.getByRole("button", { name: "Place Order", exact: true }).click();
  await expect(page.getByTestId("cart-checkout-panel")).toContainText(
    "Checkout conflict",
  );
  const after = (await snapshot(frame)).hero!;
  expect(after.uuid).toBe(before.uuid);
  expect(after.z).toBe(before.z);
  expect(after.rotation).toBe(before.rotation);
});

test("a placed order rains from the scene data, not from the page", async ({
  page,
}) => {
  await installScene(page, { freezeScene: true });
  const frame = await openScene(page);
  await page
    .getByRole("button", { name: `Add ${product.name} to cart` })
    .click();
  await expect
    .poll(async () => (await snapshot(frame)).hero?.productId)
    .toBe(product.productId);
  await page.getByRole("button", { name: "Place Order", exact: true }).click();
  await expect(page.getByTestId("home-orders")).toBeVisible();
  await page.waitForTimeout(3_000);
  expect((await snapshot(frame)).rain).toEqual([]);
});

test("the visitor's order rains once the scene data carries it", async ({
  page,
}) => {
  await installScene(page);
  const frame = await openScene(page);
  await page
    .getByRole("button", { name: `Add ${product.name} to cart` })
    .click();
  await expect
    .poll(async () => (await snapshot(frame)).hero?.productId)
    .toBe(product.productId);
  await page.getByRole("button", { name: "Place Order", exact: true }).click();
  // The mocked stream ends after one frame, so polling delivers the order.
  await expect
    .poll(async () => (await snapshot(frame)).rain.map((cup) => cup.id), {
      timeout: 10_000,
    })
    .toEqual(["ord_viz_placed"]);
});

test("a snapshot seeds the baseline once and replays rain nothing twice", async ({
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
  expect((await snapshot(frame)).hero).toBeNull();
  expect((await snapshot(frame)).rain).toEqual([]);

  // The first real snapshot seeds the rain baseline: old orders never rain.
  restoreScene();
  await expect(frame.locator("#status")).toContainText("live", {
    timeout: 10_000,
  });
  await page.waitForTimeout(500);
  expect((await snapshot(frame)).rain).toEqual([]);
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

test("a burst queues the newest ten and the floor keeps the newest seven", async ({
  page,
}) => {
  await installScene(page);
  const frame = await openScene(page);
  const { seen, floor } = await frame.evaluate(() =>
    window.__visualizerTest.simulateBurst(15),
  );
  const ids = (count: number) =>
    Array.from({ length: count }, (_, i) => `stack-${i}`).sort();
  expect(seen).toEqual(ids(10));
  expect(floor.map((cup) => cup.id).sort()).toEqual(ids(7));
  for (const cup of floor) expect(cup.state).toBe("landed");
});

test("the cup appears once a delayed add response arrives", async ({
  page,
}) => {
  const { releaseAdd } = await installScene(page, { delayAdd: true });
  const frame = await openScene(page);
  await page
    .getByRole("button", { name: `Add ${product.name} to cart` })
    .click();
  await page.waitForTimeout(500);
  expect((await snapshot(frame)).hero).toBeNull();
  releaseAdd();
  await expect
    .poll(async () => (await snapshot(frame)).hero?.productId)
    .toBe(product.productId);
});

const inspectionScript = `
function inspectGroup(group) {
  scene.updateMatrixWorld(true);
  camera.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(group);
  const corners = [];
  group.traverse(object => {
    const vertices = object.geometry?.getAttribute('position');
    if (!vertices) return;
    for (let index = 0; index < vertices.count; index++) {
      const vertex = new THREE.Vector3().fromBufferAttribute(vertices, index);
      corners.push(object.localToWorld(vertex).project(camera));
    }
  });
  return {
    uuid: group.uuid, productId: group.userData.productId,
    rotation: group.rotation.y, z: group.position.z,
    distance: group.position.distanceTo(camera.position), parts: group.children.length,
    height: box.max.y - box.min.y,
    bounds: {
      left: Math.min(...corners.map(p => p.x)), right: Math.max(...corners.map(p => p.x)),
      bottom: Math.min(...corners.map(p => p.y)), top: Math.max(...corners.map(p => p.y)),
    },
  };
}
function inspectRain(group) {
  return group.children.map(cup => ({
    id: cup.userData.orderId, state: cup.userData.state,
    x: cup.position.x, y: cup.position.y, z: cup.position.z,
    height: new THREE.Box3().setFromObject(cup).getSize(new THREE.Vector3()).y,
  }));
}
const renderedScenes = [];
{
  const handleScene = rainRenderer.handleScene;
  rainRenderer.handleScene = (sceneData) => {
    renderedScenes.push(sceneData?.latestActivityAt);
    return handleScene(sceneData);
  };
}
window.__visualizerTest = {
  scenes: () => [...renderedScenes],
  simulateDedupe() {
    const ids = (group) => group.children.map(cup => cup.userData.orderId);
    const snapshotWith = (...orderIds) => ({ recentOrders: orderIds.map(orderId => ({ orderId })) });
    const group = new THREE.Group();
    const rain = createRainRenderer({ rainGroup: group });
    rain.handleScene(snapshotWith('old'));
    rain.tick(0);
    const baseline = ids(group);
    rain.handleScene(snapshotWith('a', 'old'));
    rain.tick(200);
    const first = ids(group);
    rain.handleScene(snapshotWith('a', 'old'));
    rain.tick(400);
    const replay = ids(group);
    // A reloaded scene: its first snapshot already carries 'a'.
    const fresh = new THREE.Group();
    const reloaded = createRainRenderer({ rainGroup: fresh });
    reloaded.handleScene(snapshotWith('a', 'old'));
    reloaded.tick(0);
    reloaded.tick(200);
    return { baseline, first, replay, reloaded: ids(fresh) };
  },
  snapshot() {
    return {
      camera: { position: camera.position.toArray(), quaternion: camera.quaternion.toArray(), fov: camera.fov },
      hero: dataGroup.children[0] ? inspectGroup(dataGroup.children[0]) : null,
      rain: inspectRain(rainGroup),
    };
  },
  // One snapshot carrying count new hot orders, newest first (stack-0 is
  // the newest), played until the queue drains and every cup has landed.
  simulateBurst(count) {
    const group = new THREE.Group();
    const rain = createRainRenderer({ rainGroup: group });
    rain.handleScene({ recentOrders: [] });
    const coolsAt = new Date(Date.now() + 600000).toISOString();
    rain.handleScene({ recentOrders: Array.from({ length: count }, (_, i) =>
      ({ orderId: 'stack-' + i, temperature: 'hot', coolsAt })) });
    const seen = new Set();
    for (let now = 0; now <= count * 150 + 8000; now += 150) {
      rain.tick(now);
      for (const cup of group.children) seen.add(cup.userData.orderId);
    }
    return {
      seen: [...seen].sort(),
      floor: group.children.map(cup => ({ id: cup.userData.orderId, state: cup.userData.state })),
    };
  },
};
`;
