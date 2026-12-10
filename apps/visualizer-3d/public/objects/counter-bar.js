import * as THREE from "three";
import { ESPRESSO_PALETTE, makePsxTexture } from "../materials.js";
import { buildSquareFrustum } from "../geometry/frustum.js";

// =============================================================================
// Order counter bar — the raised surface recent-order cups stand on.
//
// A unit box from buildSquareFrustum, scaled to a long, shallow bar:
// 8 vertices / 12 triangles (Scene prop tier ≤ 120).
//
// The bar is tall enough that, seen from the fixed camera, cups on it show
// above the foreground hero cup instead of behind it.
// =============================================================================
export const COUNTER_BAR_CFG = {
  length: 1.9,   // along the row of cups
  depth:  0.3,
  height: 0.65,  // top surface; cups stand here
  texSize: 16,
};

export function buildCounterBar(cfg = COUNTER_BAR_CFG) {
  const bar = new THREE.Mesh(
    buildSquareFrustum(1, 1, cfg.height),
    new THREE.MeshLambertMaterial({
      map: makePsxTexture(ESPRESSO_PALETTE.darkBeige, cfg.texSize),
      flatShading: true,
    }),
  );
  bar.scale.set(cfg.length, 1, cfg.depth);
  bar.name = "counter-bar";
  return bar;
}
