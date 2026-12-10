import { readFile } from "node:fs/promises";
import path from "node:path";
import { expect, test, type Frame, type Page } from "@playwright/test";

// The order counter: one cup per order in `recentOrders`, steaming while the
// order is hot. The app and Three.js modules are real; only API responses
// are fixtures, and scene inspection is appended to the served module.

const publicDir = path.resolve(__dirname, "../../../apps/visualizer-3d/public");
const product = {
  productId: "prod_counter_espresso",
  sku: "CNT-ESP",
  name: "Counter Espresso",
  description: "Coffee for the order counter checks.",
  category: "drink",
  price: { amountMinor: 350, currency: "USD" },
};

type SceneOrder = {
  orderId: string;
  customerName: null;
  temperature: "hot" | "cold";
  coolsAt: string;
  vizStatus: "ok" | "idle";
  total: typeof product.price;
  lineCount: number;
  placedAt: string;
  updatedAt: string;
};

type Bounds = { left: number; right: number; bottom: number; top: number };
type CounterCup = {
  id: string;
  steaming: boolean;
  puffY: number[];
  position: number[];
  bounds: Bounds;
};
type Snapshot = {
  counter: CounterCup[];
  heroSteam: number | null;
  heroBounds: Bounds | null;
  rainSteam: number[];
};

declare global {
  interface Window {
    __counterTest: { snapshot: () => Snapshot };
  }
}

function sceneOrder(
  orderId: string,
  temperature: "hot" | "cold",
  coolsInMs: number,
  ageMs = 60_000,
): SceneOrder {
  const now = Date.now();
  const placedAt = new Date(now - ageMs).toISOString();
  return {
    orderId,
    customerName: null,
    temperature,
    coolsAt: new Date(now + coolsInMs).toISOString(),
    vizStatus: temperature === "hot" ? "ok" : "idle",
    total: product.price,
    lineCount: 1,
    placedAt,
    updatedAt: placedAt,
  };
}

// `orders` is read on every scene request, so a test can change it and
// reconnect the stream to deliver a new snapshot.
async function installCounter(page: Page, orders: SceneOrder[]) {
  const scene = () => ({
    products: [{ ...product, status: "ok" }],
    recentOrders: orders,
    orderAggregates: {
      totalCount: orders.length,
      olderCount: 0,
      temperatureCounts: {
        hot: orders.filter((o) => o.temperature === "hot").length,
        cold: orders.filter((o) => o.temperature === "cold").length,
      },
    },
    cart: null,
    latestActivityAt: Date.now(),
  });
  await page.addInitScript(() => localStorage.removeItem("expresso_demo_mode"));
  await page.route("**/viz/**", async (route) => {
    const name = new URL(route.request().url()).pathname.replace(
      /^\/viz\//,
      "",
    );
    if (name === "config.js")
      return route.fulfill({ contentType: "text/javascript", body: "" });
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
    const endpoint = new URL(route.request().url()).pathname.replace(
      /^\/api\/bff/,
      "",
    );
    const json = (body: unknown, status = 200) =>
      route.fulfill({ status, json: body });
    if (endpoint === "/health")
      return json({ status: "ok", checks: { db: "ok" } });
    if (endpoint === "/products") return json({ items: [product] });
    if (endpoint === "/visualization") return json({ scene: scene() });
    if (endpoint === "/visualization/events") {
      return route.fulfill({
        contentType: "text/event-stream",
        body: `data: ${JSON.stringify({ scene: scene() })}\n\n`,
      });
    }
    if (endpoint === "/cart") {
      return json({
        cartId: "cart_counter",
        updatedAt: new Date().toISOString(),
        itemCount: 0,
        total: { amountMinor: 0, currency: "USD" },
        items: [],
      });
    }
    if (endpoint === "/orders") return json({ items: [], nextCursor: null });
    return json({ message: "Unknown test endpoint" }, 404);
  });
}

async function counterFrame(page: Page): Promise<Frame> {
  const iframe = await page.getByTestId("visualizer-iframe").elementHandle();
  const frame = (await iframe!.contentFrame())!;
  await frame.waitForFunction(() => Boolean(window.__counterTest));
  await expect(frame.locator("#status")).toContainText("live");
  return frame;
}

const snapshot = (frame: Frame) =>
  frame.evaluate(() => window.__counterTest.snapshot());

const counterIds = async (frame: Frame) =>
  (await snapshot(frame)).counter.map((cup) => cup.id);

// Same-origin parent → iframe messages, as the Web App sends them.
async function postToVisualizer(page: Page, message: unknown) {
  await page.evaluate((data) => {
    document
      .querySelector<HTMLIFrameElement>('[data-testid="visualizer-iframe"]')!
      .contentWindow!.postMessage(data, window.location.origin);
  }, message);
}

test("each recent order sits on the counter and only hot ones steam", async ({
  page,
}) => {
  await installCounter(page, [
    sceneOrder("ord_hot", "hot", 5 * 60_000),
    sceneOrder("ord_cold", "cold", -60_000, 10 * 60_000),
  ]);
  await page.goto("/");
  const frame = await counterFrame(page);

  await expect.poll(() => counterIds(frame)).toEqual(["ord_hot", "ord_cold"]);
  const first = await snapshot(frame);
  const [hot, cold] = first.counter;
  expect(hot!.steaming).toBe(true);
  expect(cold!.steaming).toBe(false);

  // The steam moves: its puffs rise between two frames.
  await page.waitForTimeout(300);
  const later = (await snapshot(frame)).counter[0]!;
  expect(later.puffY).not.toEqual(hot!.puffY);
  await expect(page.getByText("Loading 3D Visualizer…")).toBeHidden({
    timeout: 15_000,
  });
  await page.screenshot({ path: test.info().outputPath("counter.png") });
});

test("a hot cup stops steaming at its coolsAt without a new event", async ({
  page,
}) => {
  // The feed keeps calling the order hot, as a stream that stays quiet
  // would; only the deadline the snapshot carried can stop the steam.
  const orders: SceneOrder[] = [];
  await installCounter(page, orders);
  await page.goto("/");
  const frame = await counterFrame(page);
  // Delivered once the page is live, so page load cannot eat the window.
  orders.push(sceneOrder("ord_cooling", "hot", 2_500));
  await frame.evaluate(() => document.getElementById("reload")!.click());

  await expect.poll(() => counterIds(frame)).toEqual(["ord_cooling"]);
  const steaming = (await snapshot(frame)).counter[0]!;
  expect(steaming.steaming).toBe(true);

  await expect
    .poll(async () => (await snapshot(frame)).counter[0]?.steaming, {
      timeout: 6_000,
    })
    .toBe(false);
  // The cup stays where it was; only the steam stops.
  expect((await snapshot(frame)).counter[0]!.position).toEqual(
    steaming.position,
  );
});

test("a cup leaves the counter when its order leaves recentOrders", async ({
  page,
}) => {
  const orders = [
    sceneOrder("ord_b", "hot", 5 * 60_000),
    sceneOrder("ord_a", "cold", -60_000, 10 * 60_000),
  ];
  await installCounter(page, orders);
  await page.goto("/");
  const frame = await counterFrame(page);
  await expect.poll(() => counterIds(frame)).toEqual(["ord_b", "ord_a"]);

  orders.splice(
    0,
    orders.length,
    sceneOrder("ord_c", "hot", 5 * 60_000, 0),
    orders[0]!,
  );
  await frame.evaluate(() => document.getElementById("reload")!.click());

  await expect.poll(() => counterIds(frame)).toEqual(["ord_c", "ord_b"]);
  expect((await snapshot(frame)).counter.map((cup) => cup.steaming)).toEqual([
    true,
    true,
  ]);
});

test("the main cup and rain cups never steam", async ({ page }) => {
  await installCounter(page, [sceneOrder("ord_hot", "hot", 5 * 60_000)]);
  await page.goto("/");
  const frame = await counterFrame(page);
  await expect.poll(() => counterIds(frame)).toEqual(["ord_hot"]);

  await postToVisualizer(page, {
    type: "expresso:visualizer-selection",
    selection: {
      productId: product.productId,
      product: { ...product, status: "ok" },
      phase: "ordered",
      orderId: "ord_new",
    },
  });
  await postToVisualizer(page, {
    type: "expresso:visualizer-order-placed",
    orderId: "ord_new",
  });

  await expect.poll(async () => (await snapshot(frame)).rainSteam).toEqual([0]);
  const shot = await snapshot(frame);
  expect(shot.heroSteam).toBe(0);
  expect(shot.counter[0]!.steaming).toBe(true);
});

for (const width of [1440, 1024]) {
  test(`a full counter stays in frame and above the main cup at ${width}px`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 900 });
    await installCounter(
      page,
      Array.from({ length: 10 }, (_, i) =>
        sceneOrder(`ord_${i}`, "hot", 5 * 60_000, i * 1_000),
      ),
    );
    await page.goto("/");
    const frame = await counterFrame(page);
    await expect.poll(async () => (await counterIds(frame)).length).toBe(10);

    await postToVisualizer(page, {
      type: "expresso:visualizer-selection",
      selection: {
        productId: product.productId,
        product: { ...product, status: "ok" },
        phase: "selected",
      },
    });
    await expect
      .poll(async () => (await snapshot(frame)).heroBounds)
      .not.toBeNull();
    await page.waitForTimeout(900); // the hero's spawn pop settles

    const shot = await snapshot(frame);
    for (const cup of shot.counter) {
      // Steam included: the whole cup group projects inside the canvas.
      expect(cup.bounds.left).toBeGreaterThan(-1);
      expect(cup.bounds.right).toBeLessThan(1);
      expect(cup.bounds.top).toBeLessThan(1);
      // Its base shows above the main cup's top, so the main cup in front
      // never hides it.
      expect(cup.bounds.bottom).toBeGreaterThan(shot.heroBounds!.top);
    }
    await expect(page.getByText("Loading 3D Visualizer…")).toBeHidden({
      timeout: 15_000,
    });
    await page.screenshot({
      path: test.info().outputPath(`counter-${width}.png`),
    });
  });
}

const inspectionScript = `
function ndcBounds(group) {
  scene.updateMatrixWorld(true);
  camera.updateMatrixWorld(true);
  const points = [];
  group.traverse(object => {
    const vertices = object.geometry?.getAttribute('position');
    if (!vertices) return;
    for (let index = 0; index < vertices.count; index++) {
      const vertex = new THREE.Vector3().fromBufferAttribute(vertices, index);
      points.push(object.localToWorld(vertex).project(camera));
    }
  });
  return {
    left: Math.min(...points.map(p => p.x)), right: Math.max(...points.map(p => p.x)),
    bottom: Math.min(...points.map(p => p.y)), top: Math.max(...points.map(p => p.y)),
  };
}
function steamCount(group) {
  let count = 0;
  group.traverse(object => { if (object.name === 'steam') count++; });
  return count;
}
function counterCups() {
  const cups = [];
  counterGroup.traverse(object => { if (object.userData.orderId) cups.push(object); });
  return cups.sort((a, b) => a.userData.slot - b.userData.slot);
}
window.__counterTest = {
  snapshot() {
    const hero = dataGroup.children[0];
    return {
      counter: counterCups().map(cup => {
        const steam = cup.getObjectByName('steam');
        return {
          id: cup.userData.orderId,
          steaming: Boolean(steam?.visible),
          puffY: steam ? steam.children.map(puff => puff.position.y) : [],
          position: cup.getWorldPosition(new THREE.Vector3()).toArray(),
          bounds: ndcBounds(cup),
        };
      }),
      heroSteam: hero ? steamCount(hero) : null,
      heroBounds: hero ? ndcBounds(hero) : null,
      rainSteam: rainGroup.children.map(steamCount),
    };
  },
};
`;
