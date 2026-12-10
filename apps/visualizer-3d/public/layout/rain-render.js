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
// Every placed order gets the same treatment, the visitor's own included:
// its cup comes from a snapshot, lands on a floor spot, and steams while the
// order is hot. It stays LINGER_MS after the later of its landing and its
// order's `coolsAt`, then leaves. Snapshots arrive only on domain events,
// never on the clock, so the deadline is checked every frame against the
// browser clock; a hidden tab that resumes past the linger removes the cup
// on its first frame. Steam means time since placement only.
import { ESPRESSO_PALETTE } from "../materials.js";
import { buildEspressoGroup } from "../objects/espresso-cup.js";
import { buildSteamGroup, animateSteam } from "../objects/steam.js";
import { disposeObject } from "../objects/disposal.js";

const FALL_SPEED    = 0.9;  // world units / second
const FLOOR_Y        = 0.02;
const LINGER_MS      = 900; // time a cup stays once it has landed and cooled
const MAX_SEEN       = 500; // bound on the "already rained" orderId memory
const PENDING_CAP    = 10;  // cups waiting to spawn; a burst keeps its newest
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

// Wall-clock ms until which an order steams, which is also when it cooled.
// A hot order without a deadline steams until a snapshot supplies one. A
// cold order keeps its known `coolsAt`, capped at the browser's now, so a
// server clock running ahead never makes a cold cup steam.
function deadlineOf(order) {
  const coolsAt = Date.parse(order.coolsAt);
  if (order.temperature === "hot") return Number.isFinite(coolsAt) ? coolsAt : Infinity;
  return Number.isFinite(coolsAt) ? Math.min(coolsAt, Date.now()) : -Infinity;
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
    group.userData = { orderId, spot, state: "falling", landedWall: null, hotUntil };
    rainGroup.add(group);
  }

  // A snapshot may carry an order whose cup is still queued or already on
  // the floor; its deadline follows the newest snapshot. A cold order's
  // deadline only moves earlier: with the server's clock ahead, each cold
  // snapshot caps it at the browser's now, which would otherwise keep
  // pushing the linger back under a stream of snapshots.
  function updateDeadline(orderId, hotUntil, cold) {
    const next = (current) => (cold ? Math.min(current, hotUntil) : hotUntil);
    for (const entry of pending) {
      if (entry.orderId === orderId) entry.hotUntil = next(entry.hotUntil);
    }
    for (const cup of rainGroup.children) {
      if (cup.userData.orderId === orderId) cup.userData.hotUntil = next(cup.userData.hotUntil);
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
    for (const order of orders) {
      updateDeadline(order.orderId, deadlineOf(order), order.temperature !== "hot");
    }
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
    while (pending.length > PENDING_CAP) pending.shift();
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
          ud.landedWall = wallNow;
        }
      } else if (!hot && wallNow >= Math.max(ud.landedWall, ud.hotUntil) + LINGER_MS) {
        disposeCup(cupGroup);
      }
    }
  }

  return { handleScene, tick };
}
