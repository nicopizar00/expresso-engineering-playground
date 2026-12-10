import { readFile } from "node:fs/promises";
import path from "node:path";
import { expect, test, type Frame, type Page } from "@playwright/test";

// Hot cups: a placed order's rain cup lands on the floor and steams while the
// order is hot, then leaves at its coolsAt. The app and Three.js modules are
// real; only API responses are fixtures, and scene inspection is appended to
// the served module.

const publicDir = path.resolve(__dirname, "../../../apps/visualizer-3d/public");
const product = {
  productId: "prod_hot_espresso",
  sku: "HOT-ESP",
  name: "Hot Espresso",
  description: "Coffee for the hot cup checks.",
  category: "drink",
  price: { amountMinor: 350, currency: "USD" },
};
// Floor spots for landed cups (layout/rain-render.js).
const FLOOR_SPOTS = 7;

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
type RainCup = {
  id: string;
  state: string;
  steaming: boolean;
  puffY: number[];
  position: number[];
  distance: number;
  bounds: Bounds;
};
type Snapshot = {
  rain: RainCup[];
  heroSteam: number | null;
  heroDistance: number | null;
};

declare global {
  interface Window {
    __hotCupTest: { snapshot: () => Snapshot };
  }
}

function sceneOrder(
  orderId: string,
  temperature: "hot" | "cold",
  coolsInMs: number,
  ageMs = 1_000,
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

// `orders` is read on every scene request (newest first, as the BFF sends
// it), so a test can change it and reconnect to deliver a new snapshot.
async function installScene(page: Page, orders: SceneOrder[]) {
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
        cartId: "cart_hot",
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

// The embed can miss the iframe's load event when the iframe finishes before
// the page hydrates, and then swaps the iframe for its error state after
// 12 s. Reloading it once after hydration gets a load event the embed sees.
async function openScene(page: Page): Promise<Frame> {
  await page.goto("/");
  await page.getByRole("button", { name: "Reload visualizer" }).click();
  await expect(page.getByText("Connected", { exact: true })).toBeVisible();
  return sceneFrame(page);
}

async function sceneFrame(page: Page): Promise<Frame> {
  const iframe = await page.getByTestId("visualizer-iframe").elementHandle();
  const frame = (await iframe!.contentFrame())!;
  await frame.waitForFunction(() => Boolean(window.__hotCupTest));
  await expect(frame.locator("#status")).toContainText("live");
  return frame;
}

const snapshot = (frame: Frame) =>
  frame.evaluate(() => window.__hotCupTest.snapshot());

const rainCup = async (frame: Frame, id: string) =>
  (await snapshot(frame)).rain.find((cup) => cup.id === id);

// Deliver a new snapshot the way a reconnect does.
const reconnect = (frame: Frame) =>
  frame.evaluate(() => document.getElementById("reload")!.click());

// Same-origin parent → iframe messages, as the Web App sends them.
async function postToVisualizer(page: Page, message: unknown) {
  await page.evaluate((data) => {
    document
      .querySelector<HTMLIFrameElement>('[data-testid="visualizer-iframe"]')!
      .contentWindow!.postMessage(data, window.location.origin);
  }, message);
}

const LANDING = { intervals: [100], timeout: 10_000 };

test("a placed order's cup lands and keeps steaming while the order is hot", async ({
  page,
}) => {
  const orders: SceneOrder[] = [];
  await installScene(page, orders);
  const frame = await openScene(page);

  orders.unshift(sceneOrder("ord_hot", "hot", 5 * 60_000));
  await reconnect(frame);
  await expect
    .poll(async () => (await rainCup(frame, "ord_hot"))?.state, LANDING)
    .toBe("landed");
  const landed = (await rainCup(frame, "ord_hot"))!;
  expect(landed.steaming).toBe(true);

  // Still on the floor long after the old 0.9 s despawn, steam moving.
  await page.waitForTimeout(2_000);
  const later = (await rainCup(frame, "ord_hot"))!;
  expect(later.state).toBe("landed");
  expect(later.steaming).toBe(true);
  expect(later.position).toEqual(landed.position);
  expect(later.puffY).not.toEqual(landed.puffY);
});

test("a cup stops steaming and leaves at its coolsAt without a new event", async ({
  page,
}) => {
  // The feed keeps calling the order hot, as a stream that stays quiet
  // would; only the deadline the snapshot carried can end the steam.
  const orders: SceneOrder[] = [];
  await installScene(page, orders);
  const frame = await openScene(page);

  orders.unshift(sceneOrder("ord_cooling", "hot", 6_000));
  await reconnect(frame);
  await expect
    .poll(async () => (await rainCup(frame, "ord_cooling"))?.state, LANDING)
    .toBe("landed");
  expect((await rainCup(frame, "ord_cooling"))!.steaming).toBe(true);

  await expect
    .poll(async () => (await snapshot(frame)).rain.length, { timeout: 8_000 })
    .toBe(0);
});

test("a cold order's cup lands and leaves without steaming", async ({
  page,
}) => {
  const orders: SceneOrder[] = [];
  await installScene(page, orders);
  const frame = await openScene(page);

  orders.unshift(sceneOrder("ord_cold", "cold", -60_000, 10 * 60_000));
  await reconnect(frame);
  await expect
    .poll(async () => (await rainCup(frame, "ord_cold"))?.state, LANDING)
    .toBe("landed");
  expect((await rainCup(frame, "ord_cold"))!.steaming).toBe(false);
  await expect
    .poll(async () => (await snapshot(frame)).rain.length, { timeout: 3_000 })
    .toBe(0);
});

test("the visitor's own cup steams until a snapshot gives its deadline", async ({
  page,
}) => {
  const orders: SceneOrder[] = [];
  await installScene(page, orders);
  const frame = await openScene(page);

  // Posted by the Web App before any snapshot carries the order.
  await postToVisualizer(page, {
    type: "expresso:visualizer-order-placed",
    orderId: "ord_mine",
  });
  await expect
    .poll(async () => (await rainCup(frame, "ord_mine"))?.state, LANDING)
    .toBe("landed");
  expect((await rainCup(frame, "ord_mine"))!.steaming).toBe(true);

  orders.unshift(sceneOrder("ord_mine", "cold", -1_000, 6 * 60_000));
  await reconnect(frame);
  await expect
    .poll(async () => (await snapshot(frame)).rain.length, { timeout: 3_000 })
    .toBe(0);
});

test("the main cup never steams", async ({ page }) => {
  const orders: SceneOrder[] = [];
  await installScene(page, orders);
  const frame = await openScene(page);

  await postToVisualizer(page, {
    type: "expresso:visualizer-selection",
    selection: {
      productId: product.productId,
      product: { ...product, status: "ok" },
      phase: "ordered",
      orderId: "ord_new",
    },
  });
  orders.unshift(sceneOrder("ord_new", "hot", 5 * 60_000));
  await reconnect(frame);
  await expect
    .poll(async () => (await rainCup(frame, "ord_new"))?.steaming, LANDING)
    .toBe(true);
  expect((await snapshot(frame)).heroSteam).toBe(0);
});

for (const width of [1440, 1024]) {
  test(`landed cups take free floor spots in front of the main cup, in frame, at ${width}px`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 900 });
    const orders: SceneOrder[] = [];
    await installScene(page, orders);
    const frame = await openScene(page);

    await postToVisualizer(page, {
      type: "expresso:visualizer-selection",
      selection: {
        productId: product.productId,
        product: { ...product, status: "ok" },
        phase: "selected",
      },
    });
    // Newest first, as the BFF sends recentOrders: ord_0 is the newest.
    const count = FLOOR_SPOTS + 2;
    orders.unshift(
      ...Array.from({ length: count }, (_, i) =>
        sceneOrder(`ord_${i}`, "hot", 5 * 60_000, i * 1_000),
      ),
    );
    await reconnect(frame);
    await expect
      .poll(
        async () =>
          (await snapshot(frame)).rain.filter((cup) => cup.state === "landed")
            .length,
        { intervals: [200], timeout: 15_000 },
      )
      .toBe(FLOOR_SPOTS);

    const shot = await snapshot(frame);
    // The oldest made room: the newest orders keep their cups.
    expect(shot.rain.map((cup) => cup.id).sort()).toEqual(
      Array.from({ length: FLOOR_SPOTS }, (_, i) => `ord_${i}`).sort(),
    );
    for (const cup of shot.rain) {
      expect(cup.steaming).toBe(true);
      // Steam included: the whole cup projects inside the canvas.
      expect(cup.bounds.left).toBeGreaterThan(-1);
      expect(cup.bounds.right).toBeLessThan(1);
      expect(cup.bounds.bottom).toBeGreaterThan(-1);
      expect(cup.bounds.top).toBeLessThan(1);
      // In front of the main cup, so it is never hidden behind it.
      expect(cup.distance).toBeLessThan(shot.heroDistance!);
    }
    // No two cups share floor space.
    for (const a of shot.rain) {
      for (const b of shot.rain) {
        if (a === b) continue;
        const gap = Math.hypot(
          a.position[0]! - b.position[0]!,
          a.position[2]! - b.position[2]!,
        );
        expect(gap).toBeGreaterThan(0.19);
      }
    }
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
function floorDistance(object) {
  const p = object.getWorldPosition(new THREE.Vector3());
  return Math.hypot(p.x - camera.position.x, p.z - camera.position.z);
}
function steamCount(group) {
  let count = 0;
  group.traverse(object => { if (object.name === 'steam') count++; });
  return count;
}
window.__hotCupTest = {
  snapshot() {
    const hero = dataGroup.children[0];
    return {
      rain: rainGroup.children.map(cup => {
        const steam = cup.getObjectByName('steam');
        return {
          id: cup.userData.orderId,
          state: cup.userData.state,
          steaming: Boolean(steam?.visible),
          puffY: steam ? steam.children.map(puff => puff.position.y) : [],
          position: cup.getWorldPosition(new THREE.Vector3()).toArray(),
          distance: floorDistance(cup),
          bounds: ndcBounds(cup),
        };
      }),
      heroSteam: hero ? steamCount(hero) : null,
      heroDistance: hero ? floorDistance(hero) : null,
    };
  },
};
`;
