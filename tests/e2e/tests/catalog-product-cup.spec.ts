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
      framing: () => {
        aspect: number;
        canvasSize: number[];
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

test("the cup and steam stay in frame at 4:3 and 16:9", async ({ page }) => {
  await page.setViewportSize({ width: 400, height: 300 });
  await openProduct(page);
  for (const { width, height } of [
    { width: 400, height: 300 },
    { width: 480, height: 270 },
  ]) {
    await page.setViewportSize({ width, height });
    await expect
      .poll(() => page.evaluate(() => window.__productCupTest.framing().aspect))
      .toBeCloseTo(width / height);
    const { canvasSize, cupBounds, steamBounds } = await page.evaluate(() =>
      window.__productCupTest.framing(),
    );
    expect(canvasSize).toEqual([width, height]);
    for (const bounds of [cupBounds, steamBounds]) {
      expect(bounds).toHaveLength(24);
      for (const coordinate of bounds) {
        expect(coordinate).toBeGreaterThanOrEqual(-0.9);
        expect(coordinate).toBeLessThanOrEqual(0.9);
      }
    }
  }
});

const inspectionScript = `
function projectedBounds(group) {
  const { min, max } = new THREE.Box3().setFromObject(group);
  return [min.x, max.x].flatMap(x =>
    [min.y, max.y].flatMap(y =>
      [min.z, max.z].flatMap(z => new THREE.Vector3(x, y, z).project(camera).toArray()),
    ),
  );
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
  framing() {
    camera.updateMatrixWorld();
    return {
      aspect: camera.aspect,
      canvasSize: [renderer.domElement.clientWidth, renderer.domElement.clientHeight],
      cupBounds: projectedBounds(cup),
      steamBounds: projectedBounds(steam),
    };
  },
};
`;
