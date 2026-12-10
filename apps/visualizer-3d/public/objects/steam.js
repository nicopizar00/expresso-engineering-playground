import * as THREE from "three";
import { ESPRESSO_PALETTE } from "../materials.js";

// =============================================================================
// Steam — blocky puffs rising from a hot cup's rim.
//
// Built in cup-local units (the Classic Espresso group, before its scale), so
// one steam group fits any cup size the caller scales the cup to.
//
// Polygon budget: 3 puffs × 1 quad = 6 triangles. A cup (26) plus its steam
// stays inside the Feature tier (≤ 60) in docs/visualizer/art-direction.md.
// =============================================================================
export const STEAM_CFG = {
  puffs:    3,
  puffSize: 0.22,  // quad side at the rim; shrinks as it rises
  rimY:     0.38,  // Classic Espresso rim: saucerH + gap + bodyH
  rise:     0.6,   // height a puff climbs before it loops
  drift:    0.05,  // sideways sway
  periodMs: 1600,  // one puff's full climb
  steps:    8,     // quantised motion: PS1-style stepped animation
};

export function buildSteamGroup(cfg = STEAM_CFG) {
  const group = new THREE.Group();
  group.name = "steam";
  for (let i = 0; i < cfg.puffs; i++) {
    // Each puff owns its geometry and material for clean disposal.
    const puff = new THREE.Mesh(
      new THREE.PlaneGeometry(cfg.puffSize, cfg.puffSize),
      new THREE.MeshLambertMaterial({
        color: ESPRESSO_PALETTE.lightBeige,
        flatShading: true,
        side: THREE.DoubleSide,
      }),
    );
    puff.userData.phase = i / cfg.puffs;
    group.add(puff);
  }
  animateSteam(group, 0, cfg);
  return group;
}

// Place every puff for time `now` (ms). Puffs face the group's +Z, so the
// caller orients the cup (or its parent) toward the camera.
export function animateSteam(group, now, cfg = STEAM_CFG) {
  for (const puff of group.children) {
    const t = (now / cfg.periodMs + puff.userData.phase) % 1;
    const stepped = Math.floor(t * cfg.steps) / cfg.steps;
    puff.position.set(
      Math.sin((stepped + puff.userData.phase) * Math.PI * 2) * cfg.drift,
      cfg.rimY + cfg.puffSize / 2 + stepped * cfg.rise,
      0,
    );
    puff.scale.setScalar(1 - 0.6 * stepped);
  }
}
