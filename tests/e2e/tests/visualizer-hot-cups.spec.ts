import { readFile } from "node:fs/promises";
import path from "node:path";
import { expect, test, type Frame, type Page } from "@playwright/test";

const publicDir = path.resolve(__dirname, "../../../apps/visualizer-3d/public");
const product = {
  productId: "prod_hot_espresso",
  sku: "HOT-ESP",
  name: "Hot Espresso",
  description: "Coffee for the hot cup checks.",
  category: "drink",
  price: { amountMinor: 350, currency: "USD" },
};
type LabCup = {
  orderId: string;
  column: number;
  level: number;
  state: string;
  steaming: boolean;
  position: [number, number, number];
};
type LabOrder = {
  orderId: string;
  temperature: "hot" | "cold";
  coolsAt: string;
};

declare global {
  interface Window {
    __hotCupTest: {
      start: (wall: number) => void;
      scene: (orders: LabOrder[]) => void;
      tick: (now: number, wall?: number) => void;
      cups: () => LabCup[];
      meshCounts: () => number[];
      partMatrices: () => {
        name: string;
        actual: number[];
        expected: number[];
      }[];
    };
  }
}

async function installScene(page: Page) {
  const scene = () => ({
    products: [{ ...product, status: "ok" }],
    recentOrders: [],
    orderAggregates: {
      totalCount: 0,
      olderCount: 0,
      temperatureCounts: {
        hot: 0,
        cold: 0,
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

const T = Date.parse("2026-01-01T00:00:00Z");

const orders = (offset: number, count: number) =>
  Array.from({ length: count }, (_, index) => ({
    orderId: `o${offset + index + 1}`,
    temperature: "hot" as const,
    coolsAt: new Date(T).toISOString(),
  })).reverse();

test.beforeEach(async ({ page }) => {
  await installScene(page);
  const frame = await openScene(page);
  await frame.evaluate((wall) => window.__hotCupTest.start(wall), T - 10_000);
});

const getFrame = (page: Page) =>
  page.frameLocator("[data-testid=visualizer-iframe]");
const run = async (page: Page, batches: LabOrder[][], resume = false) =>
  getFrame(page)
    .locator("body")
    .evaluate(
      (_, { batches, resume }) => {
        const lab = window.__hotCupTest;
        for (const orders of batches) lab.scene(orders);
        if (resume) {
          lab.tick(0);
          lab.tick(600_000);
        }
        const start = resume ? 600_016 : 0;
        for (let now = start; now <= start + 4992; now += 16) lab.tick(now);
        lab.tick(start + 5000);
        return lab.cups();
      },
      { batches, resume },
    );

test("a hot order lands on the first column and steams", async ({ page }) => {
  expect(await run(page, [orders(0, 1)])).toMatchObject([
    { orderId: "o1", column: 0, level: 0, state: "landed", steaming: true },
  ]);
});

test("only the top cup of a column steams", async ({ page }) => {
  const cups = await run(page, [orders(0, 3)]);
  expect(cups).toMatchObject([
    { orderId: "o1", column: 0, level: 0, steaming: false },
    { orderId: "o2", column: 0, level: 1, steaming: false },
    { orderId: "o3", column: 0, level: 2, steaming: true },
  ]);
});

test("cups stay long after cooling", async ({ page }) => {
  await run(page, [orders(0, 1)]);
  const cups = await getFrame(page)
    .locator("body")
    .evaluate((_, wall) => {
      window.__hotCupTest.tick(65_000, wall);
      return window.__hotCupTest.cups();
    }, T + 60_000);
  expect(cups).toMatchObject([
    { orderId: "o1", state: "landed", steaming: false },
  ]);
});

test("a cold order lands without steam", async ({ page }) => {
  const [order] = orders(0, 1);
  expect(
    await run(page, [
      [
        {
          ...order!,
          temperature: "cold",
          coolsAt: new Date(T - 60_000).toISOString(),
        },
      ],
    ]),
  ).toMatchObject([{ orderId: "o1", state: "landed", steaming: false }]);
});

test("the tenth cup starts a new column", async ({ page }) => {
  const cups = await run(page, [orders(0, 10)]);
  expect(cups[9]).toMatchObject({
    orderId: "o10",
    column: 1,
    level: 0,
    steaming: true,
  });
  expect(cups[8]).toMatchObject({ column: 0, level: 8, steaming: true });
});

test("the cap refuses the 2,001st cup and removes none", async ({ page }) => {
  const [first] = await run(page, [orders(0, 10)]);
  expect(first?.orderId).toBe("o1");
  const cups = await getFrame(page)
    .locator("body")
    .evaluate(
      (_, batches) => {
        const lab = window.__hotCupTest;
        for (const orders of batches) lab.scene(orders);
        for (let now = 5016; now <= 45_000; now += 16) lab.tick(now);
        return lab.cups();
      },
      Array.from({ length: 200 }, (_, index) => orders((index + 1) * 10, 10)),
    );
  expect(cups).toHaveLength(2000);
  expect(cups[0]?.orderId).toBe(first?.orderId);
  expect(cups[1999]?.orderId).toBe("o2000");
});

test("a backlog of 100 lands within five seconds", async ({ page }) => {
  const cups = await run(
    page,
    Array.from({ length: 10 }, (_, index) => orders(index * 10, 10)),
  );
  expect(cups).toHaveLength(100);
  expect(cups.every((cup) => cup.state === "landed")).toBe(true);
});

test("a resumed tab lands each cup in its own slot", async ({ page }) => {
  const cups = await run(page, [orders(0, 10), orders(10, 2)], true);
  expect(cups).toHaveLength(12);
  expect(new Set(cups.map((cup) => `${cup.column}:${cup.level}`)).size).toBe(
    12,
  );
  for (const cup of cups) {
    expect(cup.state).toBe("landed");
    expect(cup.position[1]).toBe(0.02 + cup.level * (0.38 * 0.4));
  }
});

test("a cup is drawn in the scene", async ({ page }) => {
  const cups = await run(page, [orders(0, 1)]);
  expect(cups[0]?.state).toBe("landed");
  expect(
    await getFrame(page)
      .locator("body")
      .evaluate(() => window.__hotCupTest.meshCounts()),
  ).toEqual([1, 1, 1, 1]);
});

test("a stacked cup preserves each espresso part transform", async ({
  page,
}) => {
  const cups = await run(page, [orders(0, 1)]);
  expect(cups[0]?.state).toBe("landed");
  const parts = await getFrame(page)
    .locator("body")
    .evaluate(() => window.__hotCupTest.partMatrices());

  expect(parts.map(({ name }) => name)).toEqual([
    "saucer",
    "body",
    "coffee",
    "handle",
  ]);
  for (const { name, actual, expected } of parts) {
    for (const [index, element] of expected.entries()) {
      expect(
        Math.abs(actual[index]! - element),
        `${name} matrix element ${index}`,
      ).toBeLessThanOrEqual(1e-6);
    }
  }
});

const inspectionScript = `
import { ESPRESSO_PALETTE } from "./materials.js";
import { buildEspressoGroup } from "./objects/espresso-cup.js";

let stackLab;
let stackLabGroup;
let stackLabWall;
window.__hotCupTest = {
  start(wall) {
    stackLabWall = wall;
    stackLabGroup = new THREE.Group();
    scene.add(stackLabGroup);
    stackLab = createStackRenderer({ stackGroup: stackLabGroup, maxCups: 2000 });
    stackLab.handleScene({ recentOrders: [] });
  },
  scene(orders) { stackLab.handleScene({ recentOrders: orders }); },
  tick(now, wall = stackLabWall) { stackLab.tick(now, wall); },
  cups() { return stackLab.cups(); },
  meshCounts() {
    return stackLabGroup.children.filter(object => object.isInstancedMesh).map(mesh => mesh.count);
  },
  partMatrices() {
    const reference = buildEspressoGroup(ESPRESSO_PALETTE.midBeige);
    reference.scale.setScalar(0.4);
    reference.rotation.y = Math.atan2(1.5, 2.0);
    reference.position.set(...stackLab.cups()[0].position);
    reference.updateMatrixWorld(true);
    return stackLabGroup.children.filter(object => object.isInstancedMesh).map((mesh, index) => {
      const actual = new THREE.Matrix4();
      mesh.getMatrixAt(0, actual);
      return {
        name: mesh.name,
        actual: actual.toArray(),
        expected: reference.children[index].matrixWorld.toArray(),
      };
    });
  },
};
`;
