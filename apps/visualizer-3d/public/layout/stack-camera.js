import { ROOM } from "../objects/room.js";
import { COLUMN_HEIGHT, STACK_STEP } from "./stack-layout.js";

const BASE = { position: [1.5, 0.8, 2.0], target: [0, 0.3, 0] };
const DEG = Math.PI / 180;
const DISTANCE_STEP = 0.05;

const dot = (a, b) => a.reduce((sum, value, axis) => sum + value * b[axis], 0);
const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
const lerp = (a, b, t) => a + (b - a) * t;

function viewAxes(azimuth, tiltDeg) {
  const tilt = tiltDeg * DEG;
  const x = Math.sin(azimuth);
  const z = Math.cos(azimuth);
  return {
    back: [x * Math.cos(tilt), Math.sin(tilt), z * Math.cos(tilt)],
    right: [z, 0, -x],
    up: [-x * Math.sin(tilt), Math.cos(tilt), -z * Math.sin(tilt)],
  };
}

function viewPlanes({ back, right, up }, fovDeg, aspect) {
  const vertical = Math.tan((fovDeg * DEG) / 2);
  const horizontal = vertical * aspect;
  return [
    back,
    ...[1, -1].flatMap((sign) => [
      back.map((value, axis) => horizontal * value + sign * right[axis]),
      back.map((value, axis) => vertical * value + sign * up[axis]),
    ]),
  ];
}

function suffixSupports(boxes, plane) {
  const supports = [];
  let farthest = -Infinity;
  for (let index = boxes.length - 1; index >= 0; index--) {
    const { min, max } = boxes[index];
    const corner = plane.map((value, axis) => (value < 0 ? min : max)[axis]);
    farthest = Math.max(farthest, dot(plane, corner));
    supports[index] = farthest;
  }
  return supports;
}

function fits(planes, supports, start, position, padding) {
  return planes.every(
    (plane, index) =>
      dot(plane, position) >=
      supports[index][start] + (index === 0 ? 0.1 : padding),
  );
}

function suffixCenters(boxes) {
  const centers = [];
  let min = [Infinity, Infinity, Infinity];
  let max = [-Infinity, -Infinity, -Infinity];
  for (let index = boxes.length - 1; index >= 0; index--) {
    min = min.map((value, axis) => Math.min(value, boxes[index].min[axis]));
    max = max.map((value, axis) => Math.max(value, boxes[index].max[axis]));
    centers[index] = min.map((value, axis) => (value + max[axis]) / 2);
  }
  return centers;
}

export function fitPose(boxes, aspect, options) {
  return fit(boxes, aspect, options, 0);
}

function fit(
  boxes,
  aspect,
  { fovDeg, room, margin, maxTiltDeg, base },
  minimum,
) {
  const offset = base.position.map((value, axis) => value - base.target[axis]);
  const baseDistance = Math.hypot(...offset);
  const azimuth = Math.atan2(offset[0], offset[2]);
  const baseTilt =
    Math.atan2(offset[1], Math.hypot(offset[0], offset[2])) / DEG;
  const lower = [margin - room.width / 2, margin, margin - room.depth / 2];
  const upper = [
    room.width / 2 - margin,
    room.height - margin,
    room.depth / 2 - margin,
  ];
  const inRoom = (position) =>
    position.map((value, axis) => clamp(value, lower[axis], upper[axis]));
  const makePose = (position, back, distance, tiltDeg, fittedColumns) => ({
    position,
    target: position.map((value, axis) => value - distance * back[axis]),
    distance,
    tiltDeg,
    fittedColumns,
  });

  const projections = new Map();
  function projection(tiltDeg) {
    if (!projections.has(tiltDeg)) {
      const axes = viewAxes(azimuth, tiltDeg);
      const planes = viewPlanes(axes, fovDeg, aspect);
      projections.set(tiltDeg, {
        back: axes.back,
        planes,
        supports: planes.map((plane) => suffixSupports(boxes, plane)),
      });
    }
    return projections.get(tiltDeg);
  }

  const tallest = boxes.reduce(
    (height, box) =>
      box.max[1] - box.min[1] > (COLUMN_HEIGHT - 0.5) * STACK_STEP
        ? Math.max(height, box.max[1])
        : height,
    -Infinity,
  );
  const eyeFloor = Math.min(tallest + 0.3, upper[1]);
  const baseProjection = projection(baseTilt);
  const basePosition = inRoom(base.position);
  if (
    !boxes.length ||
    (basePosition[1] >= eyeFloor &&
      minimum <= baseDistance &&
      fits(
        baseProjection.planes,
        baseProjection.supports,
        0,
        basePosition,
        margin,
      ))
  ) {
    const pose = makePose(
      basePosition,
      baseProjection.back,
      Math.max(baseDistance, minimum),
      baseTilt,
      boxes.length,
    );
    if (
      minimum <= baseDistance &&
      basePosition.every((value, axis) => value === base.position[axis])
    ) {
      pose.target = [...base.target];
    }
    return pose;
  }

  // TODO(next-steps/catalog-cup-and-order-stack): Revisit oldest-first dropping and fittedColumns at the room limit.
  const centers = suffixCenters(boxes);
  const firstDistance = Math.max(minimum, baseDistance + DISTANCE_STEP);
  const limit = Math.max(
    firstDistance,
    Math.hypot(...upper.map((value, axis) => value - lower[axis])),
  );

  function fitCenter(center, start, padding, slot) {
    for (
      let distance = firstDistance;
      distance <= limit;
      distance += DISTANCE_STEP
    ) {
      const tiltDeg = lerp(
        baseTilt,
        maxTiltDeg,
        clamp(distance - baseDistance, 0, 1),
      );
      const { back, planes, supports } = projection(tiltDeg);
      const position = inRoom(
        center.map((value, axis) => value + distance * back[axis]),
      );
      if (position[1] < eyeFloor) continue;

      const actualDistance = Math.hypot(
        ...position.map((value, axis) => value - center[axis]),
      );
      if (actualDistance < minimum - 1e-9) continue;
      const bounds = slot
        ? planes.map((plane) => suffixSupports([slot], plane))
        : supports;
      if (!fits(planes, bounds, start, position, padding)) continue;

      const pose = makePose(
        position,
        back,
        actualDistance,
        tiltDeg,
        slot ? 0 : boxes.length - start,
      );
      if (Math.abs(actualDistance - distance) < 1e-9) pose.target = [...center];
      return pose;
    }
  }

  // Keep all columns if they fit. Only the room limits can force an older column out.
  for (let start = 0; start < boxes.length; start++) {
    const padded = fitCenter(centers[start], start, margin);
    if (padded) return padded;
    const unpadded = fitCenter(centers[start], start, 0);
    if (unpadded) return unpadded;
  }

  // A full column can exceed the view near a wall even if its top slot fits.
  const newest = boxes.at(-1);
  const slot = {
    min: [
      newest.min[0],
      Math.max(newest.min[1], newest.max[1] - STACK_STEP),
      newest.min[2],
    ],
    max: newest.max,
  };
  const slotCenter = slot.min.map(
    (value, axis) => (value + slot.max[axis]) / 2,
  );
  const top = fitCenter(slotCenter, 0, 0, slot);
  if (top) return top;

  const { back, planes } = projection(maxTiltDeg);
  const slotSupports = planes.map((plane) => suffixSupports([slot], plane));
  // Give the newest slot priority over the eye-height floor in the last resort.
  let bestPosition = inRoom(
    slotCenter.map((value, axis) => value + firstDistance * back[axis]),
  );
  let bestOverflow = Infinity;
  for (let offset = firstDistance; offset > 0; offset -= DISTANCE_STEP) {
    const eye = inRoom(
      slotCenter.map((value, axis) => value + offset * back[axis]),
    );
    const overflow = Math.max(
      ...planes.map(
        (plane, index) =>
          slotSupports[index][0] + (index === 0 ? 0.1 : 0) - dot(plane, eye),
      ),
    );
    if (overflow <= 0) return makePose(eye, back, firstDistance, maxTiltDeg, 0);
    if (overflow < bestOverflow) {
      bestOverflow = overflow;
      bestPosition = eye;
    }
  }
  return makePose(bestPosition, back, firstDistance, maxTiltDeg, 0);
}

export function createStackCamera({
  camera,
  room = ROOM,
  margin = 0.3,
  maxTiltDeg = 40,
  glideMs = 1000,
}) {
  const options = { fovDeg: camera.fov, room, margin, maxTiltDeg, base: BASE };
  let current = fitPose([], camera.aspect, options);
  let goal = current;
  let glide;
  let lastBoxes = [];

  function apply(pose) {
    current = pose;
    camera.position.set(...pose.position);
    camera.lookAt(...pose.target);
  }

  function advance(now) {
    if (!glide) return;
    const progress = glideMs > 0 ? clamp((now - glide.now) / glideMs, 0, 1) : 1;
    if (progress === 1) {
      apply(goal);
      glide = undefined;
      return;
    }
    const t = 1 - (1 - progress) ** 3;
    const { from } = glide;
    const position = from.position.map((value, axis) =>
      lerp(value, goal.position[axis], t),
    );
    const distance = lerp(from.distance, goal.distance, t);
    const tiltDeg = lerp(from.tiltDeg, goal.tiltDeg, t);
    const { back } = viewAxes(
      Math.atan2(BASE.position[0], BASE.position[2]),
      tiltDeg,
    );
    apply({
      position,
      target: position.map((value, axis) => value - distance * back[axis]),
      distance,
      tiltDeg,
      fittedColumns: from.fittedColumns,
    });
  }

  apply(current);
  return {
    update(boxes, now) {
      advance(now);
      if (
        boxes.length === lastBoxes.length &&
        boxes.every(
          ({ min, max }, index) =>
            min.every((value, axis) => value === lastBoxes[index].min[axis]) &&
            max.every((value, axis) => value === lastBoxes[index].max[axis]),
        )
      )
        return;
      lastBoxes = boxes;
      const next = fit(boxes, camera.aspect, options, goal.distance);
      if (
        next.position.every((value, axis) => value === goal.position[axis]) &&
        next.target.every((value, axis) => value === goal.target[axis])
      ) {
        goal = next;
        current = { ...current, fittedColumns: next.fittedColumns };
        return;
      }
      glide = { from: current, now };
      goal = next;
      advance(now);
    },
    resize(aspect, boxes) {
      camera.aspect = aspect;
      camera.updateProjectionMatrix();
      lastBoxes = boxes;
      goal = fit(boxes, aspect, options, current.distance);
      glide = undefined;
      apply(goal);
    },
    pose() {
      return {
        ...current,
        position: [...current.position],
        target: [...current.target],
      };
    },
  };
}
