import * as THREE from "three";
import { ESPRESSO_PALETTE } from "../materials.js";
import { buildEspressoParts } from "../objects/espresso-cup.js";
import { animateSteam, buildSteamGroup } from "../objects/steam.js";
import { columnCenter, landingY, slotOf, STACK_SCALE } from "./stack-layout.js";

const CAMERA_AZIMUTH = Math.atan2(1.5, 2.0);
const DROP_HEIGHT = 0.45;
const FALL_SPEED = 1.2;
const SPAWN_STAGGER_MS = 150;
const MIN_STAGGER_MS = 16;

function deadlineOf(order, wallNow) {
  const coolsAt = Date.parse(order.coolsAt);
  if (order.temperature === "hot") {
    return Number.isFinite(coolsAt) ? coolsAt : Infinity;
  }
  // Trust the cold status even when clock skew puts coolsAt in the future.
  // Cap the deadline at receipt so the top cup cannot steam from that snapshot.
  return Number.isFinite(coolsAt) ? Math.min(coolsAt, wallNow) : -Infinity;
}

export function createStackRenderer({ stackGroup, maxCups = 2000 }) {
  const seen = new Map();
  const entries = [];
  const records = [];
  const falling = new Set();
  const columns = [];
  let hasBaseline = false;
  let lastFrameAt = null;
  let lastSpawnAt = -Infinity;

  stackGroup.userData.stackCups = records;

  const cupTransform = new THREE.Matrix4()
    .makeRotationY(CAMERA_AZIMUTH)
    .scale(new THREE.Vector3().setScalar(STACK_SCALE));
  const instanceMatrix = new THREE.Matrix4();
  const vertex = new THREE.Vector3();
  const cupBounds = new THREE.Box3();

  const parts = buildEspressoParts(ESPRESSO_PALETTE.midBeige).map(
    ({ name, geometry, material, matrix }) => {
      const mesh = new THREE.InstancedMesh(geometry, material, maxCups);
      mesh.name = name;
      mesh.count = 0;
      mesh.frustumCulled = false;
      mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      stackGroup.add(mesh);

      const transform = new THREE.Matrix4().multiplyMatrices(
        cupTransform,
        matrix,
      );
      const positions = geometry.getAttribute("position");
      for (let i = 0; i < positions.count; i++) {
        cupBounds.expandByPoint(
          vertex.fromBufferAttribute(positions, i).applyMatrix4(transform),
        );
      }
      return { mesh, transform };
    },
  );

  function remember(orderId, entry) {
    seen.set(orderId, entry);
    if (seen.size > maxCups + 500) {
      seen.delete(seen.keys().next().value);
    }
  }

  function handleScene(scene, wallNow = Date.now()) {
    const orders = scene?.recentOrders ?? [];
    if (!hasBaseline) {
      for (let i = orders.length - 1; i >= 0; i--) {
        remember(orders[i].orderId, null);
      }
      hasBaseline = true;
      return;
    }

    // Snapshots are newest first. Reserve slots in the opposite order.
    for (let i = orders.length - 1; i >= 0; i--) {
      const order = orders[i];
      const entry = seen.get(order.orderId);
      if (entry) {
        const deadline = deadlineOf(order, wallNow);
        entry.hotUntil =
          order.temperature === "hot"
            ? deadline
            : Math.min(entry.hotUntil, deadline);
      } else if (!seen.has(order.orderId) && entries.length < maxCups) {
        const queued = {
          orderId: order.orderId,
          hotUntil: deadlineOf(order, wallNow),
        };
        entries.push(queued);
        remember(order.orderId, queued);
      }
    }
  }

  function spawnCup(index) {
    const { column, level } = slotOf(index);
    const { x, z } = columnCenter(column);
    if (level === 0) {
      const steam = buildSteamGroup();
      steam.rotation.y = CAMERA_AZIMUTH;
      steam.scale.setScalar(STACK_SCALE);
      stackGroup.add(steam);
      columns.push({ steam, topIndex: index });
    } else {
      records[columns[column].topIndex].steaming = false;
      columns[column].topIndex = index;
    }
    records.push({
      orderId: entries[index].orderId,
      column,
      level,
      state: "falling",
      steaming: false,
      position: [x, landingY(level) + DROP_HEIGHT, z],
    });
    falling.add(index);
  }

  function tick(now, wallNow = Date.now()) {
    const backlog = entries.length - records.length;
    const stagger = Math.max(
      MIN_STAGGER_MS,
      SPAWN_STAGGER_MS / Math.max(1, backlog),
    );
    // TODO(next-steps/catalog-cup-and-order-stack): Allow more spawns per tick at low frame rates.
    if (backlog > 0 && now - lastSpawnAt >= stagger) {
      lastSpawnAt = now;
      spawnCup(records.length);
    }

    const dt =
      lastFrameAt === null ? 1 / 60 : Math.min((now - lastFrameAt) / 1000, 0.1);
    lastFrameAt = now;
    if (falling.size > 0) {
      for (const index of falling) {
        const cup = records[index];
        const floor = landingY(cup.level);
        const [x, y, z] = cup.position;
        cup.position[1] = Math.max(y - FALL_SPEED * dt, floor);
        if (cup.position[1] === floor) {
          cup.state = "landed";
          falling.delete(index);
        }
        for (const { mesh, transform } of parts) {
          instanceMatrix
            .makeTranslation(x, cup.position[1], z)
            .multiply(transform);
          mesh.setMatrixAt(index, instanceMatrix);
        }
      }
      for (const { mesh } of parts) {
        mesh.count = records.length;
        mesh.instanceMatrix.needsUpdate = true;
      }
    }

    for (const { steam, topIndex } of columns) {
      const cup = records[topIndex];
      cup.steaming = wallNow < entries[topIndex].hotUntil;
      steam.position.set(...cup.position);
      steam.visible = cup.steaming;
      if (steam.visible) animateSteam(steam, now);
    }
  }

  function cups() {
    return records;
  }

  function columnBoxes() {
    return columns.map(({ topIndex }) => {
      const {
        position: [x, , z],
        level,
      } = records[topIndex];
      return {
        min: [
          x + cupBounds.min.x,
          landingY(0) + cupBounds.min.y,
          z + cupBounds.min.z,
        ],
        max: [
          x + cupBounds.max.x,
          landingY(level) + cupBounds.max.y,
          z + cupBounds.max.z,
        ],
      };
    });
  }

  return { handleScene, tick, cups, columnBoxes };
}
