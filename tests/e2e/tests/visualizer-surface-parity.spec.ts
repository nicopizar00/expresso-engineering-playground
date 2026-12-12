import { expect, test, type Frame } from "@playwright/test";
import { StorefrontPage } from "../pages/StorefrontPage";

// One scene, two surfaces: the embed in the web app and the standalone page
// on port 3002. For the same snapshots both must render the same scene; the
// hero cup, which CUP-005 gives to the embed only, is the one exception.
//
// Exercises the REAL stack, no route mocking: the scene files come from
// nginx (directly on 3002, through the web app's /viz rewrite for the embed)
// and the data from the BFF over SSE (through nginx, and through the web
// app's stream route). Requires `./dev up viz` (BFF and visualizer running).
// It runs alone and only when asked (`pnpm --filter @mini-commerce/e2e
// test:e2e:parity`, see playwright.config.ts): an order placed by anyone
// else while it runs can reach one surface before the other, so the rest of
// the suite, which places real orders, must not run beside it, and neither
// may a load test. The embed loads from the suite's baseURL; set
// E2E_BASE_URL=http://localhost:3000 E2E_SKIP_WEBSERVER=1 to check the web
// container instead.
//
// The scene is read without changing it: three.js announces every Scene it
// constructs to window.__THREE_DEVTOOLS__ when that is defined.

const VIZ_URL = process.env.E2E_VIZ_URL ?? "http://localhost:3002";

type Cup = { orderId: string; state: string; spot: number; steaming: boolean };
type SurfaceScene = { status: string; heroes: number; cups: Cup[] };

type SceneObject = {
  userData: Record<string, unknown>;
  traverse: (visit: (object: SceneObject) => void) => void;
  getObjectByName: (name: string) => { visible: boolean } | undefined;
};

declare global {
  interface Window {
    __THREE_DEVTOOLS__?: EventTarget;
    __surfaceScene?: SceneObject;
  }
}

function observeScenes() {
  const devtools = new EventTarget();
  devtools.addEventListener("observe", (event) => {
    const detail = (event as CustomEvent).detail;
    if (detail?.isScene) window.__surfaceScene = detail;
  });
  window.__THREE_DEVTOOLS__ = devtools;
}

// Runs inside a surface's frame, so it must not close over anything.
function readScene(): SurfaceScene {
  const cups: Cup[] = [];
  let heroes = 0;
  window.__surfaceScene?.traverse((object) => {
    const data = object.userData;
    if (data.isHero) {
      heroes += 1;
    } else if (typeof data.orderId === "string") {
      cups.push({
        orderId: data.orderId,
        state: String(data.state),
        spot: Number(data.spot),
        steaming: Boolean(object.getObjectByName("steam")?.visible),
      });
    }
  });
  cups.sort((a, b) => a.orderId.localeCompare(b.orderId));
  return {
    status: document.getElementById("status")?.textContent ?? "",
    heroes,
    cups,
  };
}

const POLL = { intervals: [250], timeout: 20_000 };

test("both surfaces render the same scene for the same orders", async ({
  context,
  page,
}) => {
  test.setTimeout(90_000);
  await context.addInitScript(observeScenes);

  const standalone = await context.newPage();
  await standalone.goto(VIZ_URL);
  await expect(standalone.locator("#status")).toContainText("live");

  const storefront = new StorefrontPage(page);
  await storefront.gotoCatalog();
  await expect(page.getByTestId("visualizer-status")).toHaveText("Ready");
  const iframe = await page.getByTestId("visualizer-iframe").elementHandle();
  const embed: Frame = (await iframe!.contentFrame())!;
  await expect(embed.locator("#status")).toContainText("live");

  const surfaces = () =>
    Promise.all([standalone.evaluate(readScene), embed.evaluate(readScene)]);

  // Both surfaces start from the same snapshot.
  await expect(async () => {
    const [onStandalone, onEmbed] = await surfaces();
    expect(onEmbed, "embed scene vs standalone").toEqual(onStandalone);
  }).toPass(POLL);

  // A cart item becomes the hero in the embed only.
  await storefront.addProductToCart("Cup of Coffee");
  await expect(async () => {
    const [onStandalone, onEmbed] = await surfaces();
    expect([onStandalone.heroes, onEmbed.heroes], "heroes").toEqual([0, 1]);
    expect(onEmbed.cups, "embed rain vs standalone").toEqual(onStandalone.cups);
  }).toPass(POLL);

  // The placed order rains on both; with the cart empty the hero has left,
  // so the two scenes match entirely.
  await storefront.openCart();
  await storefront.proceedToCheckoutFromCartDrawer();
  await expect(storefront.placeOrderButton()).toBeEnabled();
  await storefront.placeOrder();
  const orderId = await storefront.currentOrderId();

  await expect(async () => {
    const [onStandalone, onEmbed] = await surfaces();
    expect(onStandalone.cups, "standalone rain").toContainEqual(
      expect.objectContaining({ orderId, state: "landed" }),
    );
    // Both on the stream: polling alone would match too, with both SSE
    // paths broken.
    expect(onStandalone.status, "standalone status").toBe("live (sse)");
    expect(onEmbed, "embed scene vs standalone").toEqual(onStandalone);
  }).toPass(POLL);
});
