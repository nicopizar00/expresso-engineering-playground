// Mini-commerce 3D visualizer — entry shim.
//
// Wires the DOM, the Three.js bootstrap, and the per-concern modules.
// Per-concern code lives in:
//   • materials.js          — palette, status colours, PS1 texture factory
//   • geometry/frustum.js   — buildSquareFrustum, buildOpenFrustum
//   • objects/room.js       — room and floor grid
//   • objects/espresso-cup.js — Classic Espresso (ESPRESSO_CFG dev entry)
//   • objects/scene-meshes.js — typed scene per-role meshes
//   • objects/disposal.js   — clearGroup (canvas-texture-aware)
//   • layout/render.js      — postMessage-driven selection hero + animator factories
//   • layout/rain-render.js — placed-order falling-cup rain (CUP-006)
//   • layout/counter-render.js — order counter: recent-order cups, steam while hot
//   • transport.js          — SSE primary + polling fallback
//   • fallback.js           — offline typed scene

import * as THREE from "three";
import { FALLBACK_SCENE } from "./fallback.js";
import { ROOM, buildRoom } from "./objects/room.js";
import { createRenderer, createAnimator } from "./layout/render.js";
import { initTransport } from "./transport.js";
import { createRainRenderer } from "./layout/rain-render.js";
import { createCounterRenderer } from "./layout/counter-render.js";

// DOM refs
const stage     = document.getElementById("stage");
const statusEl  = document.getElementById("status");
const reloadBtn = document.getElementById("reload");
const sampleLabel = document.getElementById("sample-scene");

// Three.js scene bootstrap
const scene = new THREE.Scene();
scene.background = new THREE.Color(0xffffff);

const camera = new THREE.PerspectiveCamera(
  55,
  stage.clientWidth / stage.clientHeight,
  0.1,
  100,
);
// One fixed product-showcase view (docs/visualizer/art-direction.md): close
// enough to read the PS1 polygon facets, high enough to see the saucer on the
// floor. Set once here and never moved — the user cannot orbit, zoom, or pan.
camera.position.set(1.5, 0.8, 2.0);
camera.lookAt(0, 0.30, 0);

const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.setSize(stage.clientWidth, stage.clientHeight);
stage.appendChild(renderer.domElement);

scene.add(new THREE.AmbientLight(0xffffff, 0.7));
const keyLight = new THREE.DirectionalLight(0xffffff, 0.6);
keyLight.position.set(3, 5, 4);
scene.add(keyLight);

buildRoom(scene, ROOM);

// All data-driven objects live here so SSE rebuilds can clear/replace cleanly.
const dataGroup = new THREE.Group();
scene.add(dataGroup);

// Factories: renderer + animator both close over dataGroup so transport can
// fire renderScene without re-passing it. Same dataGroup instance flows into
// transport for the "previous scene stays on error" guard.
const { renderScene, setSelection, sceneObjectCount } = createRenderer({ dataGroup });
const animator = createAnimator({ scene, camera, renderer, dataGroup });

// Placed-order rain — separate group and a separate tick loop from the
// domain-state animator above, but fed by the same domain-state snapshot
// (no second transport). rainGroup is part of `scene`, so the existing
// animator's renderer.render(scene, camera) already paints it; this loop
// only advances cup state, it never renders.
const rainGroup = new THREE.Group();
scene.add(rainGroup);
const rainRenderer = createRainRenderer({ rainGroup });

// Order counter — one cup per recent order, fed by the same snapshot. Its
// tick also stops steam at each order's coolsAt while the stream is quiet.
const counterGroup = new THREE.Group();
scene.add(counterGroup);
const counterRenderer = createCounterRenderer({ counterGroup });

const transport = initTransport({
  onScene(sceneData) {
    renderScene(sceneData);
    // The offline fallback scene draws mock objects; say so, in embed mode
    // too, until a real snapshot replaces it.
    if (sampleLabel) sampleLabel.hidden = sceneData !== FALLBACK_SCENE;
    // The offline/mock fallback scene (identity check — transport.js passes
    // this exact object) must never seed or perturb the rain baseline: it
    // always has an empty recentOrders, so treating it as a real snapshot
    // would lock in an empty "already seen" set and rain the entire real
    // order history in one burst the moment the BFF becomes reachable.
    try {
      if (sceneData !== FALLBACK_SCENE) rainRenderer.handleScene(sceneData);
    } catch {
      // Rain is decorative; a failure here must never degrade the
      // domain-state path that `renderScene` already completed above.
    }
    try {
      counterRenderer.handleScene(sceneData);
    } catch {
      // Same guard as rain: the counter must never break the hero path.
    }
  },
  sceneObjectCount,
  statusEl,
  dataGroup,
  fallbackScene: FALLBACK_SCENE,
});

function tickDecor() {
  const now = performance.now();
  rainRenderer.tick(now);
  try {
    counterRenderer.tick(now);
  } catch {
    // Decorative; keep the rain loop alive.
  }
  requestAnimationFrame(tickDecor);
}

reloadBtn.addEventListener("click", () => transport.connect());
window.addEventListener("resize", onResize);
onResize();

// Selection bridge — the Web App (parent window, same-origin through the
// /viz proxy) posts two messages in:
//   • expresso:visualizer-selection — the current catalog selection /
//     just-placed order; state, replayed on every load and ready ping; the
//     only source of the foreground hero (see layout/render.js).
//   • expresso:visualizer-order-placed — the visitor's placed order ID; an
//     event, sent once, that drops the visitor's own rain cup without
//     waiting for the stream (see layout/rain-render.js).
// Standalone (no parent window) never receives either and stays hero-less.
window.addEventListener("message", (event) => {
  if (window.parent === window || event.source !== window.parent ||
      event.origin !== window.location.origin) return;
  if (event.data?.type === "expresso:visualizer-selection") {
    setSelection(event.data.selection);
  } else if (event.data?.type === "expresso:visualizer-order-placed") {
    const orderId = event.data.orderId;
    if (typeof orderId !== "string" || orderId === "") return;
    try {
      rainRenderer.noteOrderPlaced(orderId);
    } catch {
      // Rain is decorative; a failure here must never break the bridge.
    }
  }
});
if (window.parent !== window) {
  window.parent.postMessage({ type: "expresso:visualizer-ready" }, window.location.origin);
}

document.addEventListener("visibilitychange", () => {
  if (document.hidden) transport.pauseForHidden();
  else transport.connect();
});

transport.connect();
animator.start();
requestAnimationFrame(tickDecor);

function onResize() {
  const { clientWidth, clientHeight } = stage;
  renderer.setSize(clientWidth, clientHeight);
  camera.aspect = clientWidth / clientHeight;
  camera.updateProjectionMatrix();
}
