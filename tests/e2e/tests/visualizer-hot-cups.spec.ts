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

type LabCup = {
  id: string;
  state: string;
  steaming: boolean;
  landedWall: number | null;
};
type LabOrder = {
  orderId: string;
  temperature: "hot" | "cold";
  coolsAt: string;
};

declare global {
  interface Window {
    __hotCupTest: {
      snapshot: () => Snapshot;
      // A private rain renderer driven by hand: `wall` is the browser clock
      // the renderer reads, so a test controls time exactly.
      lab: {
        start: () => void;
        scene: (orders: LabOrder[]) => void;
        fall: (wallMinusNow: number) => void;
        at: (wall: number) => void;
        cups: () => LabCup[];
        // Pins Date.now(), which the renderer reads for a cold deadline.
        clock: (wall: number) => void;
      };
    };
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

async function openScene(page: Page): Promise<Frame> {
  await page.goto("/");
  await expect(page.getByTestId("visualizer-status")).toHaveText("Ready");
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

// Lab time: a fixed wall clock in the past, so the renderer's own reading
// of the real clock (a cold order's deadline) never overlaps it.
const T = Date.parse("2026-01-01T00:00:00.000Z");
const labOrder = (
  orderId: string,
  temperature: "hot" | "cold",
  coolsAt: number,
): LabOrder => ({
  orderId,
  temperature,
  coolsAt: new Date(coolsAt).toISOString(),
});
const lab = {
  start: (frame: Frame) =>
    frame.evaluate(() => window.__hotCupTest.lab.start()),
  scene: (frame: Frame, orders: LabOrder[]) =>
    frame.evaluate((o) => window.__hotCupTest.lab.scene(o), orders),
  fall: (frame: Frame, wallMinusNow: number) =>
    frame.evaluate((w) => window.__hotCupTest.lab.fall(w), wallMinusNow),
  at: (frame: Frame, wall: number) =>
    frame.evaluate((w) => window.__hotCupTest.lab.at(w), wall),
  cups: (frame: Frame) => frame.evaluate(() => window.__hotCupTest.lab.cups()),
  clock: (frame: Frame, wall: number) =>
    frame.evaluate((w) => window.__hotCupTest.lab.clock(w), wall),
};

// One hot order with `coolsAt = T` that has landed well before T.
async function landedHotCup(frame: Frame) {
  await lab.start(frame);
  await lab.scene(frame, []);
  await lab.scene(frame, [labOrder("o", "hot", T)]);
  await lab.fall(frame, T - 10_000);
  expect(await lab.cups(frame)).toMatchObject([
    { id: "o", state: "landed", steaming: true },
  ]);
}

test("a landed cup stops steaming at coolsAt and leaves 900 ms later", async ({
  page,
}) => {
  await installScene(page, []);
  const frame = await openScene(page);
  await landedHotCup(frame);

  await lab.at(frame, T - 1);
  expect(await lab.cups(frame)).toMatchObject([{ steaming: true }]);
  await lab.at(frame, T);
  expect(await lab.cups(frame)).toMatchObject([{ id: "o", steaming: false }]);
  await lab.at(frame, T + 899);
  expect(await lab.cups(frame)).toMatchObject([{ id: "o", steaming: false }]);
  await lab.at(frame, T + 900);
  expect(await lab.cups(frame)).toEqual([]);
});

test("a later cold snapshot keeps the known coolsAt", async ({ page }) => {
  await installScene(page, []);
  const frame = await openScene(page);
  await landedHotCup(frame);

  await lab.at(frame, T + 100);
  await lab.scene(frame, [labOrder("o", "cold", T)]);
  await lab.at(frame, T + 899);
  expect(await lab.cups(frame)).toMatchObject([{ id: "o", steaming: false }]);
  await lab.at(frame, T + 900);
  expect(await lab.cups(frame)).toEqual([]);
});

test("a tab that resumes after the linger removes the cup on its first frame", async ({
  page,
}) => {
  await installScene(page, []);
  const frame = await openScene(page);
  await landedHotCup(frame);

  await lab.at(frame, T + 60_000);
  expect(await lab.cups(frame)).toEqual([]);
});

test("a cold order stays 900 ms after landing", async ({ page }) => {
  await installScene(page, []);
  const frame = await openScene(page);
  await lab.start(frame);
  await lab.scene(frame, []);
  await lab.scene(frame, [labOrder("o", "cold", T - 60_000)]);
  await lab.fall(frame, T - 10_000);
  const [landed] = await lab.cups(frame);
  expect(landed).toMatchObject({ id: "o", state: "landed", steaming: false });
  const landedWall = landed!.landedWall!;

  await lab.at(frame, landedWall + 899);
  expect(await lab.cups(frame)).toMatchObject([{ id: "o", steaming: false }]);
  await lab.at(frame, landedWall + 900);
  expect(await lab.cups(frame)).toEqual([]);
});

test("repeated cold snapshots do not extend the linger", async ({ page }) => {
  await installScene(page, []);
  const frame = await openScene(page);
  await lab.start(frame);
  await lab.clock(frame, T - 10_000);
  await lab.scene(frame, []);
  // The server's clock runs ahead: the order is cold, its coolsAt still
  // ahead of this browser's clock.
  const order = labOrder("o", "cold", T + 3_600_000);
  await lab.scene(frame, [order]);
  await lab.fall(frame, T - 10_000);
  const [landed] = await lab.cups(frame);
  const landedWall = landed!.landedWall!;

  // Snapshots keep coming (other orders under load), each calling it cold.
  for (let wall = landedWall + 100; wall < landedWall + 900; wall += 100) {
    await lab.clock(frame, wall);
    await lab.scene(frame, [order]);
    await lab.at(frame, wall);
  }
  expect(await lab.cups(frame)).toMatchObject([{ id: "o", steaming: false }]);
  await lab.clock(frame, landedWall + 900);
  await lab.scene(frame, [order]);
  await lab.at(frame, landedWall + 900);
  expect(await lab.cups(frame)).toEqual([]);
});

test("a cold order with coolsAt ahead of the browser clock never steams", async ({
  page,
}) => {
  await installScene(page, []);
  const frame = await openScene(page);
  const realNow = await frame.evaluate(() => Date.now());
  await lab.start(frame);
  await lab.scene(frame, []);
  // The server's clock runs ahead: it calls the order cold already.
  await lab.scene(frame, [labOrder("o", "cold", realNow + 3_600_000)]);
  await lab.fall(frame, realNow);
  expect(await lab.cups(frame)).toMatchObject([
    { id: "o", state: "landed", steaming: false },
  ]);
});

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

test("the main cup never steams", async ({ page }) => {
  const orders: SceneOrder[] = [];
  await installScene(page, orders);
  const frame = await openScene(page);

  await postToVisualizer(page, {
    type: "expresso:visualizer-selection",
    selection: {
      productId: product.productId,
      product: { ...product, status: "ok" },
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
const hotCupLab = (() => {
  let group = null;
  let rain = null;
  let now = 0;
  return {
    start() {
      group = new THREE.Group();
      rain = createRainRenderer({ rainGroup: group });
      now = 0;
    },
    scene(orders) { rain.handleScene({ recentOrders: orders }); },
    // Tick every 100 ms until every cup has landed.
    fall(wallMinusNow) {
      for (let i = 0; i < 200; i++) {
        rain.tick(now, now + wallMinusNow);
        now += 100;
        if (group.children.length > 0 &&
            group.children.every(cup => cup.userData.state === 'landed')) return;
      }
    },
    at(wall) {
      rain.tick(now, wall);
      now += 100;
    },
    clock(wall) { Date.now = () => wall; },
    cups() {
      return group.children.map(cup => ({
        id: cup.userData.orderId,
        state: cup.userData.state,
        steaming: Boolean(cup.getObjectByName('steam')?.visible),
        landedWall: cup.userData.landedWall ?? null,
      }));
    },
  };
})();
window.__hotCupTest = {
  lab: hotCupLab,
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
