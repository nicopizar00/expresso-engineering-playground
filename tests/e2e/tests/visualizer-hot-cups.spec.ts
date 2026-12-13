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

type Point = [number, number, number];
type CameraPose = {
  position: Point;
  target: Point;
  distance: number;
  tiltDeg: number;
  fittedColumns: number;
};
type CameraLab = {
  base: CameraPose;
  pose: () => CameraPose;
  fitPose: () => Promise<CameraPose>;
  land: (count: number) => void;
  resize: (aspect: number) => void;
  update: (now: number) => void;
  newestBounds: () => Point[];
  newestTopOccluded: () => boolean;
  drawCalls: () => number;
};

declare global {
  interface Window {
    __hotCupTest: {
      start: (wall: number) => void;
      scene: (orders: LabOrder[]) => void;
      tick: (now: number, wall?: number) => void;
      cups: () => LabCup[];
      camera: (aspect: number) => CameraLab;
      sceneCameraPose: () => CameraPose;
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
    if (name === "scene.js") body += inspectionScript + cameraInspectionScript;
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

const cameraBody = (page: Page) => getFrame(page).locator("body");

function expectInFrame(corners: Point[]) {
  expect(corners).toHaveLength(8);
  for (const [x, y, z] of corners) {
    expect(x).toBeGreaterThanOrEqual(-1);
    expect(x).toBeLessThanOrEqual(1);
    expect(y).toBeGreaterThanOrEqual(-1);
    expect(y).toBeLessThanOrEqual(1);
    expect(z).toBeGreaterThanOrEqual(-1);
    expect(z).toBeLessThanOrEqual(1);
  }
}

test("the camera holds the art-direction view while the stack fits", async ({
  page,
}) => {
  const poses = await cameraBody(page).evaluate(() => {
    const lab = window.__hotCupTest.camera(1.6);
    lab.land(3);
    lab.update(0);
    lab.update(1000);
    return [lab.pose(), window.__hotCupTest.sceneCameraPose()];
  });
  for (const { position, target } of poses) {
    for (const [index, value] of [1.5, 0.8, 2.0].entries()) {
      expect(Math.abs(position[index]! - value)).toBeLessThanOrEqual(1e-6);
    }
    for (const [index, value] of [0, 0.3, 0].entries()) {
      expect(Math.abs(target[index]! - value)).toBeLessThanOrEqual(1e-6);
    }
  }
});

test("the camera rises and pulls back once the stack outgrows the view", async ({
  page,
}) => {
  const { base, pose, bounds, occluded } = await cameraBody(page).evaluate(
    () => {
      const lab = window.__hotCupTest.camera(1.6);
      lab.land(60);
      lab.update(0);
      lab.update(1000);
      return {
        base: lab.base,
        pose: lab.pose(),
        bounds: lab.newestBounds(),
        occluded: lab.newestTopOccluded(),
      };
    },
  );
  expect(pose.position[1]).toBeGreaterThan(base.position[1]);
  expect(pose.distance).toBeGreaterThan(base.distance);
  expect(pose.tiltDeg).toBeGreaterThan(base.tiltDeg);
  expect(pose.tiltDeg).toBeLessThanOrEqual(40);
  expectInFrame(bounds);
  expect(occluded).toBe(false);
});

test("the camera never moves closer", async ({ page }) => {
  const { before, after } = await cameraBody(page).evaluate(() => {
    const lab = window.__hotCupTest.camera(1.6);
    lab.land(60);
    lab.update(0);
    lab.update(1000);
    const before = lab.pose().distance;
    lab.resize(2);
    return { before, after: lab.pose().distance };
  });
  expect(after).toBeGreaterThanOrEqual(before);
});

test("a narrow resize keeps the newest cup in frame", async ({ page }) => {
  const { before, after, bounds } = await cameraBody(page).evaluate(() => {
    const lab = window.__hotCupTest.camera(1.6);
    lab.land(200);
    lab.update(0);
    lab.update(1000);
    const before = lab.pose().distance;
    lab.resize(0.6);
    return { before, after: lab.pose().distance, bounds: lab.newestBounds() };
  });
  expect(after).toBeGreaterThanOrEqual(before);
  expectInFrame(bounds);
});

test("the camera stays inside the room at 2,000 cups", async ({ page }) => {
  const { pose, bounds } = await cameraBody(page).evaluate(() => {
    const lab = window.__hotCupTest.camera(1.6);
    lab.land(2000);
    lab.update(0);
    lab.update(1000);
    return { pose: lab.pose(), bounds: lab.newestBounds() };
  });
  expect(Math.abs(pose.position[0])).toBeLessThanOrEqual(2.7);
  expect(Math.abs(pose.position[2])).toBeLessThanOrEqual(2.7);
  expect(pose.position[1]).toBeLessThanOrEqual(2.7);
  expect(pose.position[1]).toBeGreaterThanOrEqual(0.3);
  expect(pose.fittedColumns).toBeGreaterThanOrEqual(1);
  expectInFrame(bounds);
});

test("the camera glides instead of cutting", async ({ page }) => {
  const { start, firstFrame, target } = await cameraBody(page).evaluate(
    async () => {
      const lab = window.__hotCupTest.camera(1.6);
      lab.land(3);
      lab.update(0);
      const start = lab.pose().position;
      lab.land(60);
      const target = (await lab.fitPose()).position;
      lab.update(1000);
      lab.update(1016);
      return { start, firstFrame: lab.pose().position, target };
    },
  );
  const distance = (a: Point, b: Point) =>
    Math.hypot(...a.map((value, index) => value - b[index]!));
  expect(distance(start, target)).toBeGreaterThan(0);
  expect(distance(start, firstFrame)).toBeGreaterThan(0);
  expect(distance(start, firstFrame)).toBeLessThan(
    distance(start, target) * 0.2,
  );
});

test("draw calls do not grow with the stack", async ({ page }) => {
  const [small, large] = await cameraBody(page).evaluate(() => {
    const lab = window.__hotCupTest.camera(1.6);
    lab.land(20);
    const small = lab.drawCalls();
    lab.land(2000);
    return [small, lab.drawCalls()];
  });
  expect(small).toBeGreaterThan(0);
  expect(large).toBe(small);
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

// Keep the existing cup tests runnable when the production camera is absent.
const cameraInspectionScript = `
import { landingY } from "./layout/stack-layout.js";

window.__hotCupTest.sceneCameraPose = () => stackCamera.pose();
window.__hotCupTest.camera = (aspect) => {
  const labCamera = new THREE.PerspectiveCamera(camera.fov, aspect, camera.near, camera.far);
  const base = { position: [1.5, 0.8, 2], target: [0, 0.3, 0] };
  labCamera.position.set(...base.position);
  labCamera.lookAt(...base.target);
  const cameraRig = createStackCamera({ camera: labCamera });
  const labScene = new THREE.Scene();
  const group = new THREE.Group();
  labScene.add(group);
  const stack = createStackRenderer({ stackGroup: group });
  stack.handleScene({ recentOrders: [] });
  let count = 0;
  let now = 0;

  function slotBox(cup) {
    const column = stack.columnBoxes()[cup.column];
    const height = column.max[1] - landingY(stack.cups().findLast(other => other.column === cup.column).level);
    const y = landingY(cup.level);
    return new THREE.Box3(
      new THREE.Vector3(column.min[0], y, column.min[2]),
      new THREE.Vector3(column.max[0], y + height, column.max[2]),
    );
  }

  return {
    base: cameraRig.pose(),
    pose: cameraRig.pose,
    async fitPose() {
      const { fitPose } = await import("./layout/stack-camera.js");
      return fitPose(stack.columnBoxes(), labCamera.aspect, {
        fovDeg: labCamera.fov, room: ROOM, margin: 0.3, maxTiltDeg: 40, base,
      });
    },
    land(total) {
      stack.handleScene({
        recentOrders: Array.from({ length: total - count }, (_, index) => ({
          orderId: String(total - index), temperature: "cold", coolsAt: "",
        })),
      });
      count = total;
      while (stack.cups().length < total || stack.cups().some(cup => cup.state !== "landed")) {
        stack.tick(now, stackLabWall);
        now += 160;
        if (now > 400_000) throw new Error("The lab stack did not finish landing");
      }
    },
    resize: (aspect) => cameraRig.resize(aspect, stack.columnBoxes()),
    update: (now) => cameraRig.update(stack.columnBoxes(), now),
    newestBounds() {
      labCamera.updateMatrixWorld();
      const { min, max } = slotBox(stack.cups().at(-1));
      return [min.x, max.x].flatMap(x =>
        [min.y, max.y].flatMap(y =>
          [min.z, max.z].map(z => new THREE.Vector3(x, y, z).project(labCamera).toArray()),
        ),
      );
    },
    newestTopOccluded() {
      const newest = stack.cups().at(-1);
      const box = slotBox(newest);
      const top = box.getCenter(new THREE.Vector3());
      top.y = box.max.y;
      const origin = labCamera.position;
      const direction = top.clone().sub(origin);
      const distance = direction.length();
      const ray = new THREE.Ray(origin, direction.normalize());
      return stack.cups().slice(0, -1).some(cup => {
        const hit = ray.intersectBox(slotBox(cup), new THREE.Vector3());
        return hit && origin.distanceTo(hit) < distance - 1e-6;
      });
    },
    drawCalls() {
      renderer.render(labScene, labCamera);
      return renderer.info.render.calls;
    },
  };
};
`;
