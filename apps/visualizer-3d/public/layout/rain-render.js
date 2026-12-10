// apps/visualizer-3d/public/layout/rain-render.js
//
// Owns rain-cup placement, fall/land/steam/disposal for placed orders — the
// rain equivalent of layout/render.js's hero-placement + animate concern,
// kept in its own file so layout/render.js is never touched. Spawns one
// falling cup per newly-observed `orderId` in the domain-state scene
// snapshot (CUP-006 in
// docs/specs/synchronized-single-cup-order-visualizer-and-live-rain.md).
// Unlike the retired workflow-traffic cups there is no "started" phase and
// no failure treatment: an order only appears in `recentOrders` once it has
// been successfully, atomically placed.
//
// A landed cup stays on its floor spot and steams while its order is hot,
// then leaves at the order's `coolsAt`. Snapshots arrive only on domain
// events, never on the clock, so the deadline is checked every frame; that
// also ends the steam on the first frame after a hidden tab resumes. A cold
// order's cup lands and leaves after SETTLE_MS. Steam means time since
// placement only.
import { ESPRESSO_PALETTE } from "../materials.js";
import { buildEspressoGroup } from "../objects/espresso-cup.js";
import { buildSteamGroup, animateSteam } from "../objects/steam.js";
import { disposeObject } from "../objects/disposal.js";

const FALL_SPEED    = 0.9;  // world units / second
const FLOOR_Y        = 0.02;
const SETTLE_MS      = 900; // minimum time on the floor before a cold cup leaves
const MAX_SEEN       = 500; // bound on the "already rained" orderId memory
const RAIN_SCALE     = 0.4; // smaller than the foreground hero (HERO_SCALE in
                             // layout/render.js) so rain is never mistaken
                             // for the interactive cup
const SPAWN_Y        = 3.0;
const SPAWN_STAGGER_MS = 150; // minimum gap between successive spawns, so a
                               // burst of newly-observed orders in one
                               // snapshot doesn't land as coincident cups

// Floor spots in front of the hero, in fill order. Each is [toward, across]:
// world units toward the fixed camera (azimuth atan2(1.5, 2.0), scene.js)
// and across the view. Two staggered rows keep every cup visible and clear
// of the hero, inside the narrow stage's frame. The spot count bounds the
// active rain objects: when all are taken, the oldest cup makes room.
const CAMERA_AZIMUTH = Math.atan2(1.5, 2.0);
const FLOOR_SPOTS = [
  [0.9, 0], [0.65, -0.105], [0.65, 0.105], [0.9, -0.21], [0.9, 0.21],
  [0.65, -0.315], [0.65, 0.315],
].map(([toward, across]) => ({
  x: Math.sin(CAMERA_AZIMUTH) * toward + Math.cos(CAMERA_AZIMUTH) * across,
  z: Math.cos(CAMERA_AZIMUTH) * toward - Math.sin(CAMERA_AZIMUTH) * across,
}));

// Wall-clock ms until which an order steams. A cold order never steams; a
// hot order without a deadline steams until a snapshot supplies one.
function deadlineOf(order) {
  if (order.temperature !== "hot") return -Infinity;
  const coolsAt = Date.parse(order.coolsAt);
  return Number.isFinite(coolsAt) ? coolsAt : Infinity;
}

export function createRainRenderer({ rainGroup }) {
  const seenOrderIds = new Set();
  let hasBaseline = false;
  let lastFrameAt = null;
  const pending = []; // { orderId, hotUntil } waiting to spawn
  let lastSpawnAt = -Infinity;

  function rememberSeen(orderId) {
    seenOrderIds.add(orderId);
    if (seenOrderIds.size > MAX_SEEN) {
      seenOrderIds.delete(seenOrderIds.values().next().value);
    }
  }

  function disposeCup(group) {
    rainGroup.remove(group);
    disposeObject(group);
  }

  function spawnCup({ orderId, hotUntil }) {
    const taken = new Set(rainGroup.children.map((cup) => cup.userData.spot));
    let spot = FLOOR_SPOTS.findIndex((_, index) => !taken.has(index));
    if (spot === -1) {
      const oldest = rainGroup.children[0];
      spot = oldest.userData.spot;
      disposeCup(oldest);
    }
    const group = buildEspressoGroup(ESPRESSO_PALETTE.midBeige);
    group.scale.setScalar(RAIN_SCALE);
    // Face the camera so the steam quads read flat-on.
    group.rotation.y = CAMERA_AZIMUTH;
    group.add(buildSteamGroup());
    group.position.set(FLOOR_SPOTS[spot].x, SPAWN_Y, FLOOR_SPOTS[spot].z);
    group.userData = { orderId, spot, state: "falling", landedAt: null, hotUntil };
    rainGroup.add(group);
  }

  // A snapshot may carry an order whose cup is still queued or already on
  // the floor (the visitor's own cup, noted before any snapshot had it).
  function updateDeadline(orderId, hotUntil) {
    for (const entry of pending) {
      if (entry.orderId === orderId) entry.hotUntil = hotUntil;
    }
    for (const cup of rainGroup.children) {
      if (cup.userData.orderId === orderId) cup.userData.hotUntil = hotUntil;
    }
  }

  // The first snapshot after a page load seeds the "already seen" set
  // without spawning cups — otherwise every page load would rain the entire
  // recentOrders history at once instead of only newly placed orders. The
  // baseline is seeded once per page load: a snapshot after an SSE
  // reconnect spawns cups for orders placed while disconnected, and
  // seenOrderIds keeps it from repeating the ones already rained.
  function handleScene(scene) {
    const orders = scene?.recentOrders ?? [];
    for (const order of orders) updateDeadline(order.orderId, deadlineOf(order));
    if (!hasBaseline) {
      for (const order of orders) rememberSeen(order.orderId);
      hasBaseline = true;
      return;
    }
    // recentOrders is newest first; queue oldest first so the newest cups
    // spawn last and keep their spots when the floor is full.
    for (const order of [...orders].reverse()) {
      if (seenOrderIds.has(order.orderId)) continue;
      rememberSeen(order.orderId);
      pending.push({ orderId: order.orderId, hotUntil: deadlineOf(order) });
    }
  }

  // The visitor's own order, posted in by the Web App the moment Place Order
  // succeeds, so its cup drops without waiting for a snapshot to carry it.
  // A snapshot that later carries the same id (or the baseline that seeds
  // it) finds it already seen, so the cup drops once, and supplies the
  // deadline its steam stops at.
  function noteOrderPlaced(orderId) {
    if (seenOrderIds.has(orderId)) return;
    rememberSeen(orderId);
    pending.push({ orderId, hotUntil: Infinity });
  }

  function tick(now, wallNow = Date.now()) {
    if (pending.length > 0 && now - lastSpawnAt >= SPAWN_STAGGER_MS) {
      lastSpawnAt = now;
      spawnCup(pending.shift());
    }
    const dt = lastFrameAt === null ? 1 / 60 : Math.min((now - lastFrameAt) / 1000, 0.1);
    lastFrameAt = now;
    for (let i = rainGroup.children.length - 1; i >= 0; i--) {
      const cupGroup = rainGroup.children[i];
      const ud = cupGroup.userData;
      const hot = wallNow < ud.hotUntil;
      const steam = cupGroup.getObjectByName("steam");
      steam.visible = hot;
      if (hot) animateSteam(steam, now);
      if (ud.state === "falling") {
        cupGroup.position.y -= FALL_SPEED * dt;
        if (cupGroup.position.y <= FLOOR_Y) {
          cupGroup.position.y = FLOOR_Y;
          ud.state = "landed";
          ud.landedAt = now;
        }
      } else if (ud.state === "landed" && !hot && now - ud.landedAt > SETTLE_MS) {
        disposeCup(cupGroup);
      }
    }
  }

  return { handleScene, noteOrderPlaced, tick };
}
