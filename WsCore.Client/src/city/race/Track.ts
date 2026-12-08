import district from '../../../../WsServer/WsServer/Games/City/District.json';
import stadium from '../../../../WsServer/WsServer/Games/City/Stadium.json';
import rules from '../../../../WsServer/WsServer/Games/City/Race.json';
import { carRadius, type Collision } from '../Driving';

/** The stadium's race rules (Race.json — the server reads the same file). */
export const raceRules = rules;
export type RaceWeapon = (typeof rules.weapons)[number];

export interface TrackPlace {
  /** The sample starting the nearest stretch. */
  index: number;
  /** Arc length of the nearest point of the centre line, 0 ≤ s < length. */
  s: number;
  /** How far the point is from the centre line. */
  distance: number;
}

/** How many samples each way a search from a known sample looks (the server's RaceTrack.Window). */
export const trackWindow = 12;

/**
 * The race track (Stadium.json, made by tools/city/stadium.mjs) — the server's RaceTrack,
 * the same arithmetic: walls at `halfWidth` from the sampled centre line, progress as the
 * arc length of the nearest point on it.
 */
export class RaceTrack {
  readonly halfWidth: number;
  readonly length: number;
  private readonly xs: number[];
  private readonly zs: number[];
  private readonly ss: number[];

  constructor(halfWidth: number, centre: readonly (readonly number[])[]) {
    this.halfWidth = halfWidth;
    this.xs = centre.map(p => p[0]);
    this.zs = centre.map(p => p[1]);
    this.ss = [];
    let length = 0;
    for (let i = 0; i < this.xs.length; i++) {
      this.ss.push(length);
      const j = (i + 1) % this.xs.length;
      length += Math.hypot(this.xs[j] - this.xs[i], this.zs[j] - this.zs[i]);
    }
    this.length = length;
  }

  get count(): number {
    return this.xs.length;
  }

  /** The nearest point of the centre line; with a hint, only the stretches round that sample. */
  locate(x: number, z: number, hint = -1): TrackPlace {
    const n = this.xs.length;
    const from = hint < 0 ? 0 : hint - trackWindow;
    const to = hint < 0 ? n - 1 : hint + trackWindow;
    let best: TrackPlace = { index: 0, s: 0, distance: Infinity };
    let bestSquared = Infinity;
    for (let k = from; k <= to; k++) {
      const i = ((k % n) + n) % n;
      const j = i + 1 === n ? 0 : i + 1;
      const ax = this.xs[i];
      const az = this.zs[i];
      const dx = this.xs[j] - ax;
      const dz = this.zs[j] - az;
      const lengthSquared = dx * dx + dz * dz;
      const t =
        lengthSquared > 0
          ? Math.min(1, Math.max(0, ((x - ax) * dx + (z - az) * dz) / lengthSquared))
          : 0;
      const px = ax + dx * t - x;
      const pz = az + dz * t - z;
      const squared = px * px + pz * pz;
      if (squared >= bestSquared) continue;
      bestSquared = squared;
      const s = this.ss[i] + t * Math.sqrt(lengthSquared);
      best = { index: i, s: s >= this.length ? s - this.length : s, distance: 0 };
    }
    best.distance = Math.sqrt(bestSquared);
    return best;
  }

  /** How deep a round car of `carRadius` at (x, z) would be in a wall; ≤ 0 = free. */
  depth(x: number, z: number, hint = -1): number {
    return this.locate(x, z, hint).distance + carRadius - this.halfWidth;
  }

  /** The centre line's point at arc length `s` (wrapped) and the way along it. */
  at(s: number): { x: number; z: number; heading: number; index: number } {
    s %= this.length;
    if (s < 0) s += this.length;
    let lo = 0;
    let hi = this.ss.length;
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      if (this.ss[mid] <= s) lo = mid;
      else hi = mid;
    }
    const j = lo + 1 === this.xs.length ? 0 : lo + 1;
    const segment = (j === 0 ? this.length : this.ss[j]) - this.ss[lo];
    const t = segment > 0 ? (s - this.ss[lo]) / segment : 0;
    const dx = this.xs[j] - this.xs[lo];
    const dz = this.zs[j] - this.zs[lo];
    return {
      x: this.xs[lo] + dx * t,
      z: this.zs[lo] + dz * t,
      heading: Math.atan2(dx, -dz),
      index: lo,
    };
  }

  /** How far ahead `to` is of `from` round the lap, in (−length/2, length/2]. */
  ahead(from: number, to: number): number {
    let d = to - from;
    if (d > this.length / 2) d -= this.length;
    else if (d <= -this.length / 2) d += this.length;
    return d;
  }
}

export const raceTrack = new RaceTrack(stadium.halfWidth, stadium.centre);
export const trackData = stadium;

/**
 * The own car's collision on the track: the walls (searched round the sample the car was last
 * at) and the other cars where they are drawn now.
 */
export class TrackCollision {
  private hint = -1;

  constructor(
    private readonly track: RaceTrack,
    private readonly others: () => Iterable<{ x: number; z: number }>
  ) {}

  /** Where the car is now: the walls are searched round here. */
  follow(x: number, z: number): void {
    this.hint = this.track.locate(x, z, this.hint).index;
  }

  readonly depth: Collision = (x, z) => {
    let depth = this.track.depth(x, z, this.hint);
    for (const other of this.others())
      depth = Math.max(depth, 2 * carRadius - Math.hypot(x - other.x, z - other.z));
    return depth;
  };
}

/** Where a car stops in the city to enter the stadium (District.json, the server's CityMap.Stadium). */
export const stadiumZone: { minX: number; maxX: number; minZ: number; maxZ: number } =
  district.stadium;
