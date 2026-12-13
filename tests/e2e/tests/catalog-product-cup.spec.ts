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
  return [...min.toArray(), ...max.toArray()];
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
