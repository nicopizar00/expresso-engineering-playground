import { ROOM } from "../objects/room.js";
import { STACK_STEP } from "./stack-layout.js";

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

function blocksTop({ min, max }, position, top) {
  let entry = 0;
  let exit = 1;
  for (let axis = 0; axis < 3; axis++) {
    const offset = top[axis] - position[axis];
    if (offset === 0) {
      if (position[axis] < min[axis] || position[axis] > max[axis])
        return false;
      continue;
    }
    const near = (min[axis] - position[axis]) / offset;
    const far = (max[axis] - position[axis]) / offset;
    entry = Math.max(entry, Math.min(near, far));
    exit = Math.min(exit, Math.max(near, far));
    if (entry > exit) return false;
  }
  return entry < 1;
}

function ceilingPose(
  boxes,
  planes,
  supports,
  position,
  lower,
  upper,
  padding,
  clearTop,
) {
  const newest = boxes.length - 1;
  const { min, max } = boxes[newest];
  const top = [(min[0] + max[0]) / 2, max[1], (min[2] + max[2]) / 2];
  const older = boxes.slice(0, newest);
  const visible = (eye) =>
    !clearTop || older.every((box) => !blocksTop(box, eye, top));
  if (clearTop && visible(position)) return;

  // At the ceiling, a lateral shift can clear a sightline blocked from the center.
  const xSteps = Math.max(1, Math.ceil((upper[0] - lower[0]) / 0.1));
  const zSteps = Math.max(1, Math.ceil((upper[2] - lower[2]) / 0.1));
  let best;
  let firstKept = newest + 1;
  let shift = Infinity;
  for (let xi = 0; xi <= xSteps; xi++) {
    const x = lerp(lower[0], upper[0], xi / xSteps);
    for (let zi = 0; zi <= zSteps; zi++) {
      const z = lerp(lower[2], upper[2], zi / zSteps);
      const eye = [x, upper[1], z];
      if (
        !fits(planes, supports, Math.min(firstKept, newest), eye, padding) ||
        !visible(eye)
      )
        continue;

      // For a fixed eye, removing older boxes can only improve the fit.
      let low = 0;
      let high = Math.min(firstKept, newest);
      while (low < high) {
        const middle = Math.floor((low + high) / 2);
        if (fits(planes, supports, middle, eye, padding)) high = middle;
        else low = middle + 1;
      }
      const nextShift = Math.hypot(x - position[0], z - position[2]);
      if (low < firstKept || nextShift < shift) {
        firstKept = low;
        shift = nextShift;
        best = eye;
      }
    }
  }
  if (best) return { position: best, fittedColumns: boxes.length - firstKept };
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

  const baseProjection = projection(baseTilt);
  const basePosition = inRoom(base.position);
  if (
    !boxes.length ||
    (minimum <= baseDistance &&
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

  const centers = suffixCenters(boxes);
  const firstDistance = baseDistance + DISTANCE_STEP;
  const limit = Math.max(
    firstDistance,
    Math.hypot(...upper.map((value, axis) => value - lower[axis])),
  );
  for (const padding of [margin, 0]) {
    // A suffix keeps the newest column even when the room cuts off the stack.
    for (let start = 0; start < boxes.length; start++) {
      for (
        let distance = firstDistance;
        distance <= limit;
        distance += DISTANCE_STEP
      ) {
        const tiltDeg = lerp(
          baseTilt,
          maxTiltDeg,
          clamp(Math.max(distance, minimum) - baseDistance, 0, 1),
        );
        const { back, planes, supports } = projection(tiltDeg);
        const position = inRoom(
          centers[start].map((value, axis) => value + distance * back[axis]),
        );
        if (fits(planes, supports, start, position, padding)) {
          if (boxes.length > 1) {
            const ceiling = projection(maxTiltDeg);
            const clear = ceilingPose(
              boxes,
              ceiling.planes,
              ceiling.supports,
              position,
              lower,
              upper,
              padding,
              true,
            );
            if (clear) {
              return makePose(
                clear.position,
                ceiling.back,
                Math.max(distance, minimum, baseDistance + 1),
                maxTiltDeg,
                clear.fittedColumns,
              );
            }
          }
          return makePose(
            position,
            back,
            Math.max(distance, minimum),
            tiltDeg,
            boxes.length - start,
          );
        }
      }
    }
  }

  // Once the eye reaches a wall, slide along the ceiling to find the newest slot.
  const { back, planes, supports } = projection(maxTiltDeg);
  const center = centers.at(-1);
  const position = inRoom(
    center.map((value, axis) => value + firstDistance * back[axis]),
  );
  const ceiling = ceilingPose(
    boxes,
    planes,
    supports,
    position,
    lower,
    upper,
    0,
    false,
  );
  const distance = Math.max(firstDistance, minimum, baseDistance + 1);
  if (ceiling) {
    return makePose(
      ceiling.position,
      back,
      distance,
      maxTiltDeg,
      ceiling.fittedColumns,
    );
  }

  // Near a wall, the full column may be taller than the view. Keep its top slot.
  const newest = boxes.at(-1);
  const slot = {
    min: [
      newest.min[0],
      Math.max(newest.min[1], newest.max[1] - STACK_STEP),
      newest.min[2],
    ],
    max: newest.max,
  };
  const slotSupports = planes.map((plane) => suffixSupports([slot], plane));
  const slotCenter = slot.min.map(
    (value, axis) => (value + slot.max[axis]) / 2,
  );
  for (let offset = firstDistance; offset > 0; offset -= DISTANCE_STEP) {
    const eye = inRoom(
      slotCenter.map((value, axis) => value + offset * back[axis]),
    );
    if (fits(planes, slotSupports, 0, eye, 0)) {
      return makePose(eye, back, distance, maxTiltDeg, 0);
    }
  }
  return makePose(position, back, distance, maxTiltDeg, 0);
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
