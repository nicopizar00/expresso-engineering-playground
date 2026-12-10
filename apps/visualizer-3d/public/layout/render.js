import { clearGroup } from "../objects/disposal.js";
import { ESPRESSO_PALETTE } from "../materials.js";
import { ESPRESSO_CFG, buildEspressoGroup } from "../objects/espresso-cup.js";

// The foreground hero: one still cup for this browser's own selection,
// posted in from the Web App through scene.js's message bridge. The domain
// feed (renderScene) supplies the product's live asset settings; it never
// picks what is on stage, so other sessions' carts (k6's included) cannot
// appear here.
export const HERO_SCALE   = 1.45;
export const HERO_FLOOR_Y = 0.002;

function buildHero(product) {
  const cfg = product.assetConfig ? { ...ESPRESSO_CFG, ...product.assetConfig } : ESPRESSO_CFG;
  const cup = buildEspressoGroup(ESPRESSO_PALETTE.lightBeige, cfg);
  cup.position.set(0, HERO_FLOOR_Y, 0);
  cup.scale.setScalar(HERO_SCALE);
  cup.userData = { productId: product.productId, isHero: true };
  return cup;
}

export function createRenderer({ dataGroup }) {
  let currentScene = null;
  let selection = null;
  let assetKey = null;

  function renderSelection() {
    const product = selection && (
      currentScene?.products?.find((item) => item.productId === selection.productId)
      ?? selection.product
    );

    // Only a drink has a cup; any other selection leaves the stage empty.
    if (!product || product.category !== "drink") {
      clearGroup(dataGroup);
      assetKey = null;
      return;
    }

    // Repeated snapshots must not rebuild the cup; new asset settings do.
    const nextKey = JSON.stringify([
      product.productId, product.category, product.assetConfig,
    ]);
    if (assetKey === nextKey) return;
    clearGroup(dataGroup);
    dataGroup.add(buildHero(product));
    assetKey = nextKey;
  }

  function renderScene(scene) {
    currentScene = scene;
    renderSelection();
  }

  // scene.js re-checks message origin/type before calling this, but the
  // shape itself is re-validated here too: this is the boundary a malformed
  // postMessage payload would corrupt render state through. Fields other
  // than productId and product (an old Web App's phase) are ignored.
  function setSelection(next) {
    if (next !== null && (
      !next || typeof next.productId !== "string" || !next.productId ||
      (next.product && next.product.productId !== next.productId)
    )) return;
    selection = next;
    renderSelection();
  }

  return { renderScene, setSelection };
}
