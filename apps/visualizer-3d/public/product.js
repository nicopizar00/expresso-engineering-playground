import * as THREE from "three";
import { ESPRESSO_PALETTE } from "./materials.js";
import { buildEspressoGroup } from "./objects/espresso-cup.js";
import { animateSteam, buildSteamGroup } from "./objects/steam.js";

const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
renderer.setClearAlpha(0);
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
const canvas = renderer.domElement;
document.body.append(canvas);

const scene = new THREE.Scene();
// Leave room for the saucer and handle through a full turn and the highest puff.
const camera = new THREE.PerspectiveCamera(38, 1, 0.25, 10);
camera.position.set(1.25, 1, 1.85);
camera.lookAt(0, 0.47, 0);

scene.add(new THREE.AmbientLight(0xffffff, 0.7));
const keyLight = new THREE.DirectionalLight(0xffffff, 0.6);
keyLight.position.set(3, 5, 4);
scene.add(keyLight);

const cup = buildEspressoGroup(ESPRESSO_PALETTE.lightBeige);
const steam = buildSteamGroup();
steam.position.copy(cup.position);
steam.scale.copy(cup.scale);
// Turn the puffs toward the camera while keeping the steam's rise vertical.
steam.rotation.y = Math.atan2(
  camera.position.x - steam.position.x,
  camera.position.z - steam.position.z,
);
scene.add(cup, steam);

function resize() {
  const { clientWidth, clientHeight } = canvas;
  if (!clientWidth || !clientHeight) return;
  renderer.setSize(clientWidth, clientHeight, false);
  camera.aspect = clientWidth / clientHeight;
  camera.updateProjectionMatrix();
}

resize();
new ResizeObserver(resize).observe(canvas);

const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
let previousFrame;
function draw(now) {
  if (previousFrame !== undefined && !reducedMotion.matches) {
    cup.rotation.y += (0.48 * (now - previousFrame)) / 1000;
  }
  previousFrame = now;
  animateSteam(steam, now);
  renderer.render(scene, camera);
  requestAnimationFrame(draw);
}

renderer.render(scene, camera);
requestAnimationFrame(draw);

function postReady() {
  window.parent.postMessage(
    { type: "expresso:visualizer-ready" },
    window.location.origin,
  );
}

// A ping recovers a ready message sent before the parent was listening.
window.addEventListener("message", (event) => {
  if (
    window.parent === window ||
    event.source !== window.parent ||
    event.origin !== window.location.origin
  ) {
    return;
  }
  if (event.data?.type === "expresso:visualizer-ping") postReady();
});
if (window.parent !== window) postReady();
