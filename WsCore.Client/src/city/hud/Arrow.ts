export interface Point {
  x: number;
  y: number;
}

export interface RingArrow {
  /** The target is within the ring round the car: it is in sight, no arrow is needed. */
  inside: boolean;
  /** Where the arrow sits: on the ring, on the line from the car towards the target. */
  x: number;
  y: number;
  /** Radians, 0 = pointing right, clockwise (screen y grows down). */
  angle: number;
}

/** The ring's radius as a share of the screen's short side (half = touching its edges). */
export const ringShare = 0.42;
/** The ring never shrinks below this share, even with the car near an edge. */
const smallestRing = 0.22;

/**
 * Places the arrow to a target on a ring round the own car (the circle inscribed in what the
 * screen shows, never drawn): on the line from the car to the target, pointing at it. A target
 * inside the ring is in sight — no arrow.
 * @param from the own car on screen
 * @param margin kept free between the ring and the screen's edges, in pixels
 */
export function ringArrow(
  from: Point,
  target: Point,
  width: number,
  height: number,
  margin = 40
): RingArrow & { radius: number } {
  const short = Math.min(width, height);
  const room = Math.min(from.x, width - from.x, from.y, height - from.y) - margin;
  const radius = Math.max(short * smallestRing, Math.min(short * ringShare, room));
  const dx = target.x - from.x;
  const dy = target.y - from.y;
  const angle = Math.atan2(dy, dx);
  if (Math.hypot(dx, dy) <= radius)
    return { inside: true, x: target.x, y: target.y, angle, radius };
  return {
    inside: false,
    x: from.x + Math.cos(angle) * radius,
    y: from.y + Math.sin(angle) * radius,
    angle,
    radius,
  };
}

/** Directions the arrow sprite is drawn in: its angle is rounded to one of these. */
export const arrowDirections = 64;
/** The arrow sprite's side, in its own pixels. */
export const arrowSize = 19;

/**
 * The arrow as pixel art for a direction (0 = right, clockwise): a fat arrowhead on a short
 * shaft, rasterised afresh at the angle — not a turned picture, so its pixels stay square.
 * Rows of 'f' fill, 's' its shaded half, 'o' outline, '.' clear.
 */
export function arrowRows(angle: number, size = arrowSize): string[] {
  const step = (Math.PI * 2) / arrowDirections;
  const a = Math.round(angle / step) * step;
  const cos = Math.cos(a);
  const sin = Math.sin(a);
  const c = (size - 1) / 2;
  // In the arrow's own frame (u along it, v across, both in pixels from the middle).
  const inArrow = (u: number, v: number) => {
    const head = u >= -1 && u <= 7.5 && Math.abs(v) <= (7.5 - u) * 0.95;
    const shaft = u >= -7.5 && u < -0.5 && Math.abs(v) <= 2.6;
    return head || shaft;
  };
  const filled = (x: number, y: number) => {
    const px = x - c;
    const py = y - c;
    return inArrow(px * cos + py * sin, -px * sin + py * cos);
  };
  const rows: string[] = [];
  for (let y = 0; y < size; y++) {
    let row = '';
    for (let x = 0; x < size; x++) {
      if (filled(x, y)) {
        // The half on the arrow's right (seen along it) is a shade darker: it reads as a solid.
        const v = -(x - c) * sin + (y - c) * cos;
        row += v > 0.5 ? 's' : 'f';
      } else {
        const near = filled(x - 1, y) || filled(x + 1, y) || filled(x, y - 1) || filled(x, y + 1);
        row += near ? 'o' : '.';
      }
    }
    rows.push(row);
  }
  return rows;
}

/** The closest of some points to (x, z), or null when there are none. */
export function nearest<T extends { x: number; z: number }>(
  points: readonly T[],
  x: number,
  z: number
): T | null {
  let best: T | null = null;
  let bestDistance = Infinity;
  for (const point of points) {
    const distance = Math.hypot(point.x - x, point.z - z);
    if (distance < bestDistance) {
      bestDistance = distance;
      best = point;
    }
  }
  return best;
}
