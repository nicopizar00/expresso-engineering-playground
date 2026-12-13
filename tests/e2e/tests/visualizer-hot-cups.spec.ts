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
  slotBounds: () => Point[][];
  stackBounds: () => { center: Point; tallestTop: number; columns: number };
  drawCalls: () => number;
};

declare global {
  interface Window {
    __hotCupTest: {
      start: (wall: number) => void;
      scene: (orders: LabOrder[], wall?: number) => void;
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

test("a cold order with coolsAt ahead of the browser clock never steams", async ({
  page,
}) => {
  const [order] = orders(0, 1);
  expect(await run(page, [[{ ...order!, temperature: "cold" }]])).toMatchObject(
    [{ orderId: "o1", state: "landed", steaming: false }],
  );
});

test("a later cold snapshot keeps the known coolsAt", async ({ page }) => {
  const [order] = orders(0, 1);
  const [cup] = await run(page, [[order!]]);
  expect(cup?.steaming).toBe(true);
  const steam = await getFrame(page)
    .locator("body")
    .evaluate(
      (_, { order, deadline }) => {
        const lab = window.__hotCupTest;
        lab.scene(
          [
            {
              ...order,
              temperature: "cold",
              coolsAt: new Date(deadline + 2000).toISOString(),
            },
          ],
          deadline + 1000,
        );
        // Sample both sides of the original deadline after a browser clock correction.
        lab.tick(5016, deadline - 1);
        const before = lab.cups()[0]!.steaming;
        lab.tick(5032, deadline);
        return [before, lab.cups()[0]!.steaming];
      },
      { order: order!, deadline: T },
    );
  expect(steam).toEqual([true, false]);
});

test("repeated cold snapshots do not extend the deadline", async ({ page }) => {
  const [order] = orders(0, 1);
  const cold = { ...order!, temperature: "cold" as const };
  await run(page, [[cold]]);
  const cups = await getFrame(page)
    .locator("body")
    .evaluate(
      (_, { order, firstReceipt }) => {
        const lab = window.__hotCupTest;
        for (const elapsed of [100, 200, 300]) {
          lab.scene([order], firstReceipt + elapsed);
        }
        // A clock correction to the first receipt still leaves the cup cold.
        lab.tick(5016, firstReceipt);
        return lab.cups();
      },
      { order: cold, firstReceipt: T - 10_000 },
    );
  expect(cups).toMatchObject([
    { orderId: "o1", state: "landed", steaming: false },
  ]);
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
  const { base, pose, bounds, stack } = await cameraBody(page).evaluate(() => {
    const lab = window.__hotCupTest.camera(1.6);
    lab.land(60);
    lab.update(0);
    lab.update(1000);
    return {
      base: lab.base,
      pose: lab.pose(),
      bounds: lab.newestBounds(),
      stack: lab.stackBounds(),
    };
  });
  expect(pose.position[1]).toBeGreaterThan(stack.tallestTop + 0.29);
  expect(pose.distance).toBeGreaterThan(base.distance);
  expect(pose.tiltDeg).toBeGreaterThan(base.tiltDeg);
  expect(pose.tiltDeg).toBeLessThanOrEqual(40);
  expect(pose.fittedColumns).toBe(stack.columns);
  expectInFrame(bounds);
});

const distanceBetween = (a: Point, b: Point) =>
  Math.hypot(...a.map((value, index) => value - b[index]!));
const eyeDistance = (pose: CameraPose) =>
  distanceBetween(pose.position, pose.target);

test("the camera never moves closer", async ({ page }) => {
  const { before, after, center } = await cameraBody(page).evaluate(() => {
    const lab = window.__hotCupTest.camera(0.6);
    lab.land(40);
    lab.update(0);
    lab.update(1000);
    const before = lab.pose();
    lab.resize(1.6);
    return { before, after: lab.pose(), center: lab.stackBounds().center };
  });
  expect(eyeDistance(after)).toBeGreaterThanOrEqual(eyeDistance(before) - 1e-6);
  expect(distanceBetween(after.position, center)).toBeGreaterThanOrEqual(
    distanceBetween(before.position, center) - 1e-6,
  );
  expect(distanceBetween(after.target, center)).toBeLessThanOrEqual(1e-6);
});

test("the camera never moves closer as the stack grows", async ({ page }) => {
  const poses = await cameraBody(page).evaluate(() => {
    const lab = window.__hotCupTest.camera(1.6);
    return Array.from({ length: 28 }, (_, index) => {
      lab.land(54 + index);
      lab.update(index * 2000);
      lab.update(index * 2000 + 1000);
      return { pose: lab.pose(), center: lab.stackBounds().center };
    });
  });
  let previous = 0;
  for (const { pose, center } of poses) {
    const distance = eyeDistance(pose);
    expect(distance).toBeGreaterThanOrEqual(previous - 1e-6);
    expect(distanceBetween(pose.target, center)).toBeLessThanOrEqual(1e-6);
    previous = distance;
  }
});

test("a narrow resize keeps the newest cup in frame", async ({ page }) => {
  const { before, after, bounds } = await cameraBody(page).evaluate(() => {
    const lab = window.__hotCupTest.camera(1.6);
    lab.land(200);
    lab.update(0);
    lab.update(1000);
    const before = lab.pose();
    lab.resize(0.6);
    return { before, after: lab.pose(), bounds: lab.newestBounds() };
  });
  expect(eyeDistance(after)).toBeGreaterThanOrEqual(eyeDistance(before) - 1e-6);
  expectInFrame(bounds);
});

test("the camera frames every column mid-room", async ({ page }) => {
  const { pose, stack, slots } = await cameraBody(page).evaluate(() => {
    const lab = window.__hotCupTest.camera(1.6);
    lab.land(200);
    lab.update(0);
    lab.update(1000);
    return {
      pose: lab.pose(),
      stack: lab.stackBounds(),
      slots: lab.slotBounds(),
    };
  });
  expect(pose.fittedColumns).toBe(stack.columns);
  expect(slots).toHaveLength(200);
  for (const bounds of slots) expectInFrame(bounds);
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

test("the newest cup stays in frame while the stack grows to 2,000", async ({
  page,
}) => {
  const misses = await cameraBody(page).evaluate(() => {
    const clipped = [];
    for (const aspect of [1.6, 0.6]) {
      const lab = window.__hotCupTest.camera(aspect);
      let now = 0;
      for (let count = 1600; count <= 2000; count++) {
        lab.land(count);
        lab.update(now);
        now += 1000 + 16;
        lab.update(now);
        const bounds = lab.newestBounds();
        if (!bounds.every(([x, y]) => x >= -1 && x <= 1 && y >= -1 && y <= 1)) {
          clipped.push({ aspect, count, bounds });
          break;
        }
      }
    }
    return clipped;
  });
  expect(misses).toEqual([]);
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
  expect(distanceBetween(start, target)).toBeGreaterThan(0);
  expect(distanceBetween(start, firstFrame)).toBeGreaterThan(0);
  expect(distanceBetween(start, firstFrame)).toBeLessThan(
    distanceBetween(start, target) * 0.2,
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
  scene(orders, wall = stackLabWall) {
    stackLab.handleScene({ recentOrders: orders }, wall);
  },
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

  function projectSlot(cup, columns, columnTops) {
    const column = columns[cup.column];
    const height = column.max[1] - landingY(columnTops[cup.column]);
    const y = landingY(cup.level);
    return [column.min[0], column.max[0]].flatMap(x =>
      [y, y + height].flatMap(y =>
        [column.min[2], column.max[2]].map(z =>
          new THREE.Vector3(x, y, z).project(labCamera).toArray()),
      ),
    );
  }

  function projectSlots(cups) {
    labCamera.updateMatrixWorld();
    const columns = stack.columnBoxes();
    const tops = [];
    for (const cup of stack.cups()) tops[cup.column] = cup.level;
    return cups.map(cup => projectSlot(cup, columns, tops));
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
      const deadline = now + 400_000;
      while (stack.cups().length < total || stack.cups().some(cup => cup.state !== "landed")) {
        stack.tick(now, stackLabWall);
        now += 160;
        if (now > deadline) throw new Error("The lab stack did not finish landing");
      }
    },
    resize: (aspect) => cameraRig.resize(aspect, stack.columnBoxes()),
    update: (now) => cameraRig.update(stack.columnBoxes(), now),
    newestBounds: () => projectSlots([stack.cups().at(-1)])[0],
    slotBounds: () => projectSlots(stack.cups()),
    stackBounds() {
      const columns = stack.columnBoxes();
      const min = [0, 1, 2].map(axis => Math.min(...columns.map(box => box.min[axis])));
      const max = [0, 1, 2].map(axis => Math.max(...columns.map(box => box.max[axis])));
      return {
        center: min.map((value, axis) => (value + max[axis]) / 2),
        tallestTop: max[1],
        columns: columns.length,
      };
    },
    drawCalls() {
      renderer.render(labScene, labCamera);
      return renderer.info.render.calls;
    },
  };
};
`;
