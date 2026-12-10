// apps/visualizer-3d/public/layout/counter-render.js
//
// Owns the order counter: one cup per order in the domain-state snapshot's
// `recentOrders`, standing on a bar behind the foreground hero. A cup
// steams while its order is hot and stops in place at the order's
// `coolsAt`. Snapshots arrive only on domain events, never on the clock, so
// the deadline is checked every frame here; that also stops the steam on
// the first frame after a hidden tab resumes. Steam means time since
// placement only. The hero and the rain cups never steam.
// See docs/next-steps/expresso-order-counter.md.
import * as THREE from "three";
import { ESPRESSO_PALETTE } from "../materials.js";
import { buildEspressoGroup } from "../objects/espresso-cup.js";
import { COUNTER_BAR_CFG, buildCounterBar } from "../objects/counter-bar.js";
import { buildSteamGroup, animateSteam } from "../objects/steam.js";
import { disposeObject } from "../objects/disposal.js";

// The fixed camera sits at azimuth atan2(1.5, 2.0) around the origin
// (scene.js). Turning the counter by the same angle lines the bar up across
// the view and turns the steam quads toward the camera.
const CAMERA_AZIMUTH = Math.atan2(1.5, 2.0);
const COUNTER_DISTANCE = 1.2;  // behind the hero, away from the camera
const CUP_SCALE        = 0.3;  // smaller than rain (0.5) and hero (1.45)
const SLOT_SPACING     = 0.17; // world units between cup centres
const SLOTS            = 10;   // the BFF's recentOrders window

export function createCounterRenderer({ counterGroup }) {
  counterGroup.rotation.y = CAMERA_AZIMUTH;
  counterGroup.position.set(
    -Math.sin(CAMERA_AZIMUTH) * COUNTER_DISTANCE,
    0,
    -Math.cos(CAMERA_AZIMUTH) * COUNTER_DISTANCE,
  );
  counterGroup.add(buildCounterBar());

  const cups = new Map(); // orderId → cup group

  function slotX(slot) {
    // Newest order (slot 0) at the right end of the row.
    return ((SLOTS - 1) / 2 - slot) * SLOT_SPACING;
  }

  function buildCup(orderId) {
    // Light beige, like the hero, so cups read against the dark bar.
    const cup = buildEspressoGroup(ESPRESSO_PALETTE.lightBeige);
    cup.scale.setScalar(CUP_SCALE);
    cup.add(buildSteamGroup());
    cup.userData = { orderId, slot: 0, hotUntil: -Infinity };
    counterGroup.add(cup);
    cups.set(orderId, cup);
    return cup;
  }

  function handleScene(scene) {
    const orders = (scene?.recentOrders ?? []).slice(0, SLOTS);
    const present = new Set(orders.map((order) => order.orderId));
    for (const [orderId, cup] of cups) {
      if (present.has(orderId)) continue;
      counterGroup.remove(cup);
      disposeObject(cup);
      cups.delete(orderId);
    }
    orders.forEach((order, slot) => {
      const cup = cups.get(order.orderId) ?? buildCup(order.orderId);
      const coolsAt = Date.parse(order.coolsAt);
      cup.userData.slot = slot;
      // Without a deadline (an older BFF), follow the snapshot's verdict.
      cup.userData.hotUntil = order.temperature !== "hot"
        ? -Infinity
        : Number.isFinite(coolsAt) ? coolsAt : Infinity;
      cup.position.set(slotX(slot), COUNTER_BAR_CFG.height, 0);
    });
  }

  function tick(now, wallNow = Date.now()) {
    for (const cup of cups.values()) {
      const steam = cup.getObjectByName("steam");
      steam.visible = wallNow < cup.userData.hotUntil;
      if (steam.visible) animateSteam(steam, now);
    }
  }

  return { handleScene, tick };
}
