export const COLUMN_HEIGHT = 9;
export const STACK_SCALE = 0.4;
export const STACK_STEP = 0.38 * STACK_SCALE;
// Leave clearance between saucers after they rotate toward the camera.
export const COLUMN_SPACING = 0.32;

export function slotOf(index) {
  return {
    column: Math.floor(index / COLUMN_HEIGHT),
    level: index % COLUMN_HEIGHT,
  };
}

// TODO(next-steps/catalog-cup-and-order-stack): Advance the fill along the camera view direction.
export function columnCenter(column) {
  if (column === 0) return { x: 0, z: 0 };

  // Ring r starts after the inner (2r - 1) square, on the +X edge.
  const ring = Math.ceil((Math.sqrt(column + 1) - 1) / 2);
  const edgeLength = 2 * ring;
  const offset = column - (edgeLength - 1) ** 2;
  const edge = Math.floor(offset / edgeLength);
  const step = offset % edgeLength;
  const [x, z] = [
    [ring, 1 - ring + step],
    [ring - 1 - step, ring],
    [-ring, ring - 1 - step],
    [1 - ring + step, -ring],
  ][edge];
  return { x: x * COLUMN_SPACING, z: z * COLUMN_SPACING };
}

export function landingY(level) {
  return 0.02 + level * STACK_STEP;
}
