// Mini-commerce 3D visualizer — entry shim.
//
// Wires the DOM, the Three.js bootstrap, and the per-concern modules.
// Per-concern code lives in:
//   • materials.js          — palette, status colours, PS1 texture factory
//   • geometry/frustum.js   — buildSquareFrustum, buildOpenFrustum
//   • objects/room.js       — room and floor grid
//   • objects/espresso-cup.js — Classic Espresso (ESPRESSO_CFG dev entry)
//   • objects/disposal.js   — clearGroup (canvas-texture-aware)
//   • layout/render.js      — postMessage-driven selection hero
//   • layout/rain-render.js — placed-order falling-cup rain (CUP-006)
//   • transport.js          — SSE primary + polling fallback
//   • fallback.js           — offline typed scene

import * as THREE from "three";
import { FALLBACK_SCENE } from "./fallback.js";
import { ROOM, buildRoom } from "./objects/room.js";
import { createRenderer } from "./layout/render.js";
import { initTransport } from "./transport.js";
import { createRainRenderer } from "./layout/rain-render.js";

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

const { renderScene, setSelection } = createRenderer({ dataGroup });

// Placed-order rain: its own group, fed by the same domain-state snapshot
// (no second transport) and advanced by the frame loop below.
const rainGroup = new THREE.Group();
scene.add(rainGroup);
const rainRenderer = createRainRenderer({ rainGroup });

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
  },
  sceneObjectCount: () => dataGroup.children.length,
  statusEl,
  dataGroup,
  fallbackScene: FALLBACK_SCENE,
});

// One frame loop: advance the rain, then paint the whole scene.
function frame() {
  rainRenderer.tick(performance.now());
  renderer.render(scene, camera);
  requestAnimationFrame(frame);
}

reloadBtn.addEventListener("click", () => transport.connect());
window.addEventListener("resize", onResize);
onResize();

// Selection bridge — the Web App (parent window, same-origin through the
// /viz proxy) posts two messages in:
//   • expresso:visualizer-selection — the cup in the visitor's cart, or
//     null; state, replayed on every ready; the only source of the
//     foreground hero (see layout/render.js).
//   • expresso:visualizer-ping — asked while the embed is loading; answered
//     with expresso:visualizer-ready, which the scene also posts once at
//     boot (a parent that hydrates after this iframe loaded misses that).
// Standalone (no parent window) never receives any and stays hero-less.
window.addEventListener("message", (event) => {
  if (window.parent === window || event.source !== window.parent ||
      event.origin !== window.location.origin) return;
  if (event.data?.type === "expresso:visualizer-selection") {
    setSelection(event.data.selection);
  } else if (event.data?.type === "expresso:visualizer-ping") {
    window.parent.postMessage({ type: "expresso:visualizer-ready" }, window.location.origin);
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
requestAnimationFrame(frame);

function onResize() {
  const { clientWidth, clientHeight } = stage;
  renderer.setSize(clientWidth, clientHeight);
  camera.aspect = clientWidth / clientHeight;
  camera.updateProjectionMatrix();
}
