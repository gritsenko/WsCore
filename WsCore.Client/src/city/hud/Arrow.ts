export interface Point {
  x: number;
  y: number;
}

/** Margins of the screen the arrow keeps out of (panels, the touch buttons), in pixels. */
export interface Insets {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

/** A panel the arrow must not sit on, in screen pixels. */
export interface Rect {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

export interface EdgeArrow {
  /** The target is on screen, inside the margins and not under a panel: no arrow is needed. */
  inside: boolean;
  /** Where the arrow sits: on the edge of the free area, on the line towards the target. */
  x: number;
  y: number;
  /** Radians, 0 = pointing right, clockwise (screen y grows down) — a CSS `rotate`. */
  angle: number;
}

/**
 * Places an arrow at the edge of the screen's free area, pointing from `from` (the own car on
 * screen) to a target that may be far outside it. The arrow stops short of the panels in
 * `avoid` (the corners of the screen), where the line to the target runs into one.
 */
export function edgeArrow(
  from: Point,
  target: Point,
  width: number,
  height: number,
  insets: Insets,
  avoid: readonly Rect[] = []
): EdgeArrow {
  const left = insets.left;
  const top = insets.top;
  const right = Math.max(left, width - insets.right);
  const bottom = Math.max(top, height - insets.bottom);
  const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));
  const ox = clamp(from.x, left, right);
  const oy = clamp(from.y, top, bottom);
  const dx = target.x - ox;
  const dy = target.y - oy;
  const angle = Math.atan2(dy, dx);
  const within = (rect: Rect, x: number, y: number) =>
    x >= rect.left && x <= rect.right && y >= rect.top && y <= rect.bottom;
  const inside =
    within({ left, top, right, bottom }, target.x, target.y) &&
    !avoid.some(rect => within(rect, target.x, target.y));
  if (inside || (dx === 0 && dy === 0)) return { inside: true, x: target.x, y: target.y, angle };
  // The share of the way to the target at which the line leaves the free area.
  let t = 1;
  if (dx > 0) t = Math.min(t, (right - ox) / dx);
  if (dx < 0) t = Math.min(t, (left - ox) / dx);
  if (dy > 0) t = Math.min(t, (bottom - oy) / dy);
  if (dy < 0) t = Math.min(t, (top - oy) / dy);
  for (const rect of avoid) {
    if (within(rect, ox, oy)) continue;
    // Where the line enters the panel (the slab test), if it does before `t`.
    let enter = 0;
    let leave = t;
    for (const [o, d, min, max] of [
      [ox, dx, rect.left, rect.right],
      [oy, dy, rect.top, rect.bottom],
    ]) {
      if (d === 0) {
        if (o < min || o > max) leave = -1;
        continue;
      }
      const a = (min - o) / d;
      const b = (max - o) / d;
      enter = Math.max(enter, Math.min(a, b));
      leave = Math.min(leave, Math.max(a, b));
    }
    if (enter <= leave) t = Math.min(t, enter);
  }
  return { inside: false, x: ox + dx * t, y: oy + dy * t, angle };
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
