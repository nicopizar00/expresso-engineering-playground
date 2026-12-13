// Mini-commerce 3D visualizer — entry shim.
//
// Wires the DOM, the Three.js bootstrap, and the per-concern modules.
// Per-concern code lives in:
//   • materials.js          — palette, status colours, PS1 texture factory
//   • geometry/frustum.js   — buildSquareFrustum, buildOpenFrustum
//   • objects/room.js       — room and floor grid
//   • objects/espresso-cup.js — Classic Espresso (ESPRESSO_CFG dev entry)
//   • objects/steam.js      — animated steam puffs
//   • layout/stack-layout.js — spiral grid and cup slots
//   • layout/stack-render.js — falling cups and shared stack meshes
//   • transport.js          — SSE primary + polling fallback

import * as THREE from "three";
import { ROOM, buildRoom } from "./objects/room.js";
import { initTransport } from "./transport.js";
import { createStackRenderer } from "./layout/stack-render.js";

// DOM refs
const stage     = document.getElementById("stage");
const statusEl  = document.getElementById("status");
const reloadBtn = document.getElementById("reload");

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

// The order renderer uses the scene transport and advances in the frame loop.
const stackGroup = new THREE.Group();
scene.add(stackGroup);
const stackRenderer = createStackRenderer({ stackGroup });

// Only real snapshots reach onScene: a failed first fetch renders nothing,
// so the stack baseline waits for the first real snapshot.
const transport = initTransport({
  onScene(sceneData) {
    try {
      stackRenderer.handleScene(sceneData);
    } catch {
      // Keep the transport running if rendering a snapshot fails.
    }
  },
  statusEl,
});

// One frame loop: advance the stack, then paint the whole scene.
function frame() {
  stackRenderer.tick(performance.now());
  renderer.render(scene, camera);
  requestAnimationFrame(frame);
}

reloadBtn.addEventListener("click", () => transport.connect());
window.addEventListener("resize", onResize);
onResize();

// The same-origin embed pings while loading to recover a ready message
// sent before the parent hydrated.
window.addEventListener("message", (event) => {
  if (window.parent === window || event.source !== window.parent ||
      event.origin !== window.location.origin) return;
  if (event.data?.type === "expresso:visualizer-ping") {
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
