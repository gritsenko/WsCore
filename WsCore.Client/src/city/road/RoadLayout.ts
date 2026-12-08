import { carRadius, type Collision } from '../Driving';

/**
 * Roadmap day 01 — the grey-road experiment (`.plans/voxel-city-roadmap/01-road-experiment.md`):
 * two roads between hubs, generated deterministically, without art. Pure: the layouts, their
 * collision and their surface; the page draws them (`RoadLab`).
 *
 * Every layout is made in its own frame — "along" = local +x from the start, "across" = local
 * +z — and put into the world by a `RoadFrame` (west → east as made, or south → north).
 */

/** How a patch of ground drives: multipliers of the tyres' grip and of the top speed. */
export interface Surface {
  grip: number;
  speed: number;
}

export const asphalt: Surface = { grip: 1, speed: 1 };
/** Rubble: the ruins' loose ground (00-map: grip × 0.7, speed × 0.8). */
export const rubble: Surface = { grip: 0.7, speed: 0.8 };

export type RoadKind = 'highway' | 'ruins';
export type RoadDirection = 'east' | 'north';

/** A small deterministic generator (mulberry32). */
export function random(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Local layout ↔ world. East keeps the layout as made (along = +x); north turns it a quarter
 * so that along = −z (up the screen). Headings: 0 = −z, π/2 = +x, as everywhere in the city.
 */
export class RoadFrame {
  /** The turn about the vertical (three.js rotation.y) that puts the layout in the world. */
  readonly turn: number;

  constructor(readonly direction: RoadDirection = 'east') {
    this.turn = direction === 'north' ? Math.PI / 2 : 0;
  }

  toWorld(x: number, z: number): { x: number; z: number } {
    return this.direction === 'north' ? { x: z, z: -x } : { x, z };
  }

  toLocal(x: number, z: number): { x: number; z: number } {
    return this.direction === 'north' ? { x: -z, z: x } : { x, z };
  }

  heading(local: number): number {
    return local - this.turn;
  }
}

/** A box in the layout's frame, centred at (x, z). */
export interface Box {
  x: number;
  z: number;
  width: number;
  depth: number;
  height: number;
}

const boxDepth = (box: Box, x: number, z: number) => {
  const dx = Math.max(0, Math.abs(x - box.x) - box.width / 2);
  const dz = Math.max(0, Math.abs(z - box.z) - box.depth / 2);
  return carRadius - Math.hypot(dx, dz);
};

// ---- the highway: a long open corridor -----------------------------------------------------

/** A traffic dummy's lane: which way and how far from the centre line (+ = right of eastbound). */
export interface Lane {
  /** +1 along the road, −1 against it. */
  way: 1 | -1;
  lateral: number;
}

export interface Highway {
  kind: 'highway';
  length: number;
  halfWidth: number;
  /** The centre line, [x, z] every `spacing` units from the start. */
  centre: [number, number][];
  spacing: number;
  /** Wrecks on the shoulders and the broken span's blocks. */
  boxes: Box[];
  /** Where the eastbound side is closed (along the road), the traffic merging round it. */
  broken: { from: number; to: number; minLateral: number };
  lanes: Lane[];
  /** Arc length where the start / finish lines are. */
  start: number;
  finish: number;
}

/**
 * The highway (00-map, «Магистраль»): `length` units of three lanes each way, gentle bends,
 * wrecks on the shoulders, one broken span where the eastbound side is closed.
 */
export function makeHighway(seed = 1, length = 2100, halfWidth = 15): Highway {
  const rnd = random(seed);
  const spacing = 2;
  const p1 = rnd() * Math.PI * 2;
  const p2 = rnd() * Math.PI * 2;
  const centre: [number, number][] = [];
  let x = 0;
  let z = 0;
  for (let s = 0; s <= length + 0.001; s += spacing) {
    centre.push([x, z]);
    // Straight for the first 60 units, then long, gentle bends (the direction stays roughly east).
    const bendIn = Math.min(1, Math.max(0, (s - 60) / 120));
    const angle =
      bendIn *
      (0.42 * Math.sin((2 * Math.PI * s) / 760 + p1) +
        0.16 * Math.sin((2 * Math.PI * s) / 290 + p2));
    x += Math.cos(angle) * spacing;
    z += Math.sin(angle) * spacing;
  }
  const road: Highway = {
    kind: 'highway',
    length: (centre.length - 1) * spacing,
    halfWidth,
    centre,
    spacing,
    boxes: [],
    broken: { from: 0, to: 0, minLateral: 0 },
    lanes: [
      { way: 1, lateral: 4.5 },
      { way: 1, lateral: 10 },
      { way: -1, lateral: -5.5 },
      { way: -1, lateral: -10 },
    ],
    start: 20,
    finish: (centre.length - 1) * spacing - 25,
  };
  const corridor = new Corridor(road);
  // Wrecks on the shoulders, never in the first or last 150 units.
  for (let i = 0; i < 9; i++) {
    const s = 150 + ((road.length - 300) * (i + rnd() * 0.6)) / 9;
    const side = rnd() < 0.5 ? -1 : 1;
    const p = corridor.point(s, side * (halfWidth - 1.3));
    road.boxes.push({ x: p.x, z: p.z, width: 3, depth: 2, height: 1.4 });
  }
  // The broken span: the eastbound side (lateral > 0) is closed for 70 units past 60 % of the way.
  const from = Math.round(road.length * 0.6);
  road.broken = { from, to: from + 70, minLateral: 1.5 };
  for (let s = from; s <= from + 70; s += 3) {
    for (let lateral = 3.5; lateral < halfWidth; lateral += 3) {
      const p = corridor.point(s, lateral);
      road.boxes.push({ x: p.x, z: p.z, width: 3, depth: 3, height: s === from ? 2.4 : 0.8 });
    }
  }
  return road;
}

/** The highway's geometry: the nearest point of the centre line, points by arc length. */
export class Corridor {
  private hint = -1;

  constructor(readonly road: Highway) {}

  /** The nearest point of the centre line: its arc length and the signed distance (+ = right). */
  locate(x: number, z: number, hint = this.hint): { index: number; s: number; lateral: number } {
    const { centre, spacing } = this.road;
    const last = centre.length - 2;
    const from = hint < 0 ? 0 : Math.max(0, hint - 12);
    const to = hint < 0 ? last : Math.min(last, hint + 12);
    let best = { index: 0, s: 0, lateral: 0 };
    let bestSquared = Infinity;
    for (let i = from; i <= to; i++) {
      const [ax, az] = centre[i];
      const dx = centre[i + 1][0] - ax;
      const dz = centre[i + 1][1] - az;
      const lengthSquared = dx * dx + dz * dz;
      const t = Math.min(1, Math.max(0, ((x - ax) * dx + (z - az) * dz) / lengthSquared));
      const px = x - (ax + dx * t);
      const pz = z - (az + dz * t);
      const squared = px * px + pz * pz;
      if (squared >= bestSquared) continue;
      bestSquared = squared;
      // Right of a road running +x is +z: the cross product's sign.
      const side = dx * pz - dz * px >= 0 ? 1 : -1;
      best = { index: i, s: (i + t) * spacing, lateral: side * Math.sqrt(squared) };
    }
    return best;
  }

  /** Where the car is now: the walls are searched round here. */
  follow(x: number, z: number): void {
    this.hint = this.locate(x, z, this.hint).index;
  }

  /** The point `lateral` to the right of the centre line at arc length `s`, and the way there. */
  point(s: number, lateral = 0): { x: number; z: number; heading: number } {
    const { centre, spacing } = this.road;
    const clamped = Math.min(Math.max(0, s), (centre.length - 1) * spacing - 0.001);
    const i = Math.floor(clamped / spacing);
    const t = clamped / spacing - i;
    const [ax, az] = centre[i];
    const [bx, bz] = centre[i + 1];
    const dx = (bx - ax) / spacing;
    const dz = (bz - az) / spacing;
    return {
      x: ax + (bx - ax) * t - dz * lateral,
      z: az + (bz - az) * t + dx * lateral,
      heading: Math.atan2(dx, -dz),
    };
  }

  /**
   * How deep a round car at (x, z) is in the walls or a box; ≤ 0 = free. Past the ends the
   * nearest point is an end of the centre line, so the corridor is closed by round caps.
   */
  readonly depth: Collision = (x, z) => {
    const { lateral } = this.locate(x, z);
    let depth = Math.abs(lateral) + carRadius - this.road.halfWidth;
    for (const box of this.road.boxes) {
      if (Math.abs(box.x - x) > 6 || Math.abs(box.z - z) > 6) continue;
      depth = Math.max(depth, boxDepth(box, x, z));
    }
    return depth;
  };

  /**
   * Where a traffic dummy of this lane is at a time: its own speed along the lane, round the
   * road between the ends, moving over to the open side at the broken span.
   */
  dummy(lane: Lane, speed: number, offset: number, seconds: number) {
    const { road } = this;
    const span = road.length - 120;
    const run = (offset + speed * seconds) % span;
    const s = lane.way > 0 ? 60 + run : road.length - 60 - run;
    let lateral = lane.lateral;
    if (lane.way > 0) {
      const { from, to } = road.broken;
      // Over to just left of the closed side, easing in and out over 40 units.
      const into = Math.min(1, Math.max(0, (s - (from - 50)) / 40, 0));
      const out = Math.min(1, Math.max(0, (to + 50 - s) / 40));
      const merge = Math.min(into, out);
      lateral = lane.lateral + (-1 - lane.lateral) * merge;
    }
    const p = this.point(s, lateral);
    return { x: p.x, z: p.z, heading: lane.way > 0 ? p.heading : p.heading + Math.PI, s };
  }
}

// ---- the ruins: a field of fallen blocks --------------------------------------------------

export const enum Cell {
  Solid = 0,
  /** Rubble: the loose ground. */
  Rubble = 1,
  /** A beaten track along a through passage: drives as asphalt. */
  Track = 2,
  /** Inside the tunnel: narrow and dark. */
  Tunnel = 3,
  /** The multi-storey car park's floor. */
  Deck = 4,
}

export interface Ruins {
  kind: 'ruins';
  /** Cell size in world units. */
  cell: number;
  /** Cells along (x) and across (z); the field's local x = 0 … nx · cell, z = −nz · cell / 2 … */
  nx: number;
  nz: number;
  cells: Uint8Array;
  /** Height of a solid cell's block, units. */
  heights: Float32Array;
  /** The through passages' centres across, per column — for tests and the dead ends. */
  passes: Int16Array[];
  /** The dead ends' last cells (where loot will lie, day 16). */
  deadEnds: { x: number; z: number }[];
  /** Areas named for the log: the tunnel, the car park. */
  rooms: { name: string; x0: number; x1: number; z0: number; z1: number }[];
  start: { x: number; z: number };
  /** The finish line, local x. */
  finish: number;
  length: number;
  width: number;
}

/**
 * The ruins (00-map, «Руины»): `length` × `width` units of collapsed blocks with three through
 * passages of different widths that wander and cross, cross-links between them, three dead ends,
 * a tunnel (a long narrow stretch) and a multi-storey car park (a maze of pillars).
 */
export function makeRuins(seed = 1, length = 1300, width = 320): Ruins {
  const rnd = random(seed * 7919 + 13);
  const cell = 4;
  const nx = Math.round(length / cell);
  const nz = Math.round(width / cell);
  const cells = new Uint8Array(nx * nz); // all solid
  const at = (x: number, z: number) => x + z * nx;
  const inside = (x: number, z: number) => x > 0 && z > 0 && x < nx - 1 && z < nz - 1;
  const carve = (x: number, z: number, kind: Cell = Cell.Rubble) => {
    if (!inside(x, z)) return;
    const i = at(x, z);
    // A track or a room's floor stays what it is.
    if (cells[i] === Cell.Solid || kind > cells[i]) cells[i] = kind;
  };

  // Three through passages: random walks across the field, wide / medium / narrow.
  const widths = [4, 3, 2];
  const bands: [number, number][] = [
    [6, Math.floor(nz * 0.4)],
    [Math.floor(nz * 0.3), Math.floor(nz * 0.7)],
    [Math.floor(nz * 0.6), nz - 7],
  ];
  const passes: Int16Array[] = [];
  for (let p = 0; p < 3; p++) {
    const line = new Int16Array(nx);
    const [lo, hi] = bands[p];
    let centre = (lo + hi) / 2;
    let drift = 0;
    for (let x = 0; x < nx; x++) {
      drift = drift * 0.92 + (rnd() - 0.5) * 0.5;
      centre = Math.min(hi, Math.max(lo, centre + drift));
      // A lane changes by at most one cell a column, so the passage never shears apart.
      const c = Math.round(centre);
      line[x] = x === 0 ? c : Math.max(line[x - 1] - 1, Math.min(line[x - 1] + 1, c));
      const w = widths[p];
      for (let dz = -Math.floor(w / 2); dz < w - Math.floor(w / 2); dz++) {
        // The middle cell or two of a passage are the beaten track.
        const track = w <= 2 || Math.abs(dz + 0.5 - (w % 2 ? 0.5 : 0)) < 1;
        carve(x, line[x] + dz, track ? Cell.Track : Cell.Rubble);
      }
    }
    passes.push(line);
  }

  // Cross-links between neighbouring passages, about every 200 units.
  for (let x = 30; x < nx - 30; x += 40 + Math.floor(rnd() * 20)) {
    const p = rnd() < 0.5 ? 0 : 1;
    const a = Math.min(passes[p][x], passes[p + 1][x]);
    const b = Math.max(passes[p][x], passes[p + 1][x]);
    for (let z = a; z <= b; z++) for (let dx = -1; dx <= 1; dx++) carve(x + dx, z);
  }

  // The tunnel: on the middle passage, 30 cells (120 units) two cells wide, walled in tight.
  const tunnelFrom = Math.floor(nx * 0.66);
  const tunnelTo = tunnelFrom + 30;
  for (let x = tunnelFrom; x < tunnelTo; x++) {
    const c = passes[1][x];
    for (let z = c - 4; z <= c + 4; z++) if (inside(x, z)) cells[at(x, z)] = Cell.Solid;
    for (let z = c - 1; z <= c; z++) cells[at(x, z)] = Cell.Tunnel;
  }

  // The car park: an open deck with a grid of pillars and a few walls — a maze with short cuts.
  const parkX0 = Math.floor(nx * 0.35);
  const parkX1 = parkX0 + 28;
  const parkZ0 = Math.max(2, passes[0][parkX0] - 10);
  const parkZ1 = Math.min(nz - 3, parkZ0 + 26);
  for (let x = parkX0; x <= parkX1; x++)
    for (let z = parkZ0; z <= parkZ1; z++) cells[at(x, z)] = Cell.Deck;
  for (let x = parkX0 + 2; x < parkX1 - 1; x += 3)
    for (let z = parkZ0 + 2; z < parkZ1 - 1; z += 3) {
      cells[at(x, z)] = Cell.Solid;
      // Walls of pillars with gaps: closed between some neighbours.
      if (rnd() < 0.35 && x + 3 < parkX1 - 1) {
        cells[at(x + 1, z)] = Cell.Solid;
        if (rnd() < 0.5) cells[at(x + 2, z)] = Cell.Solid;
      }
    }

  // Three dead ends off the outer passages, each ending in a small yard.
  const deadEnds: { x: number; z: number }[] = [];
  for (let k = 0; k < 3; k++) {
    const x = Math.floor(nx * (0.2 + 0.28 * k + rnd() * 0.06));
    const outer = k % 2 === 0 ? 0 : 2;
    const way = outer === 0 ? -1 : 1;
    const from = passes[outer][x];
    const reach = 8 + Math.floor(rnd() * 5);
    let z = from;
    for (let step = 0; step < reach && inside(x, z + way); step++) {
      z += way;
      carve(x, z);
      carve(x + 1, z);
    }
    for (let dx = -1; dx <= 2; dx++) for (let dz = 0; dz < 3; dz++) carve(x + dx, z + way * dz);
    deadEnds.push({ x: (x + 1) * cell, z: (z + way * 1 + 0.5) * cell - (nz * cell) / 2 });
  }

  // Start and finish yards across the whole width, so every passage begins and ends there.
  for (let x = 1; x < 8; x++) for (let z = 1; z < nz - 1; z++) carve(x, z, Cell.Track);
  for (let x = nx - 8; x < nx - 1; x++) for (let z = 1; z < nz - 1; z++) carve(x, z, Cell.Track);

  // Debris in the open: single blocks where everything round is open (never narrows a passage).
  const open = (x: number, z: number) => inside(x, z) && cells[at(x, z)] !== Cell.Solid;
  for (let x = 10; x < nx - 10; x++)
    for (let z = 2; z < nz - 2; z++) {
      if (cells[at(x, z)] !== Cell.Rubble || rnd() > 0.05) continue;
      let clear = true;
      for (let dz = -2; dz <= 2 && clear; dz++)
        for (let dx = -2; dx <= 2 && clear; dx++) if (!open(x + dx, z + dz)) clear = false;
      if (clear) cells[at(x, z)] = Cell.Solid;
    }

  // The blocks' heights: low enough that none hides a passage north of it (hidden ≈ 0.58 × h).
  const heights = new Float32Array(nx * nz);
  for (let i = 0; i < heights.length; i++) heights[i] = 1.5 + rnd() * rnd() * 5;

  const z0 = -(nz * cell) / 2;
  return {
    kind: 'ruins',
    cell,
    nx,
    nz,
    cells,
    heights,
    passes,
    deadEnds,
    rooms: [
      { name: 'тоннель', x0: tunnelFrom * cell, x1: tunnelTo * cell, z0: z0, z1: -z0 },
      {
        name: 'парковка',
        x0: parkX0 * cell,
        x1: (parkX1 + 1) * cell,
        z0: parkZ0 * cell + z0,
        z1: (parkZ1 + 1) * cell + z0,
      },
    ],
    start: { x: 4 * cell, z: (passes[1][4] + 0.5) * cell + z0 },
    finish: (nx - 6) * cell,
    length: nx * cell,
    width: nz * cell,
  };
}

/** The ruins' cells: collision against solid cells and the surface underfoot. */
export class Field {
  private readonly z0: number;

  constructor(readonly ruins: Ruins) {
    this.z0 = -(ruins.nz * ruins.cell) / 2;
  }

  cellAt(x: number, z: number): Cell {
    const { cell, nx, nz, cells } = this.ruins;
    const cx = Math.floor(x / cell);
    const cz = Math.floor((z - this.z0) / cell);
    if (cx < 0 || cz < 0 || cx >= nx || cz >= nz) return Cell.Solid;
    return cells[cx + cz * nx] as Cell;
  }

  surface(x: number, z: number): Surface {
    return this.cellAt(x, z) === Cell.Rubble ? rubble : asphalt;
  }

  /** How deep a round car at (x, z) is in a block (or the field's edge); ≤ 0 = free. */
  readonly depth: Collision = (x, z) => {
    const { cell, nx, nz, cells } = this.ruins;
    const fx = x / cell;
    const fz = (z - this.z0) / cell;
    const reach = Math.ceil(carRadius / cell) + 1;
    let depth = -Infinity;
    for (let cz = Math.floor(fz) - reach; cz <= Math.floor(fz) + reach; cz++)
      for (let cx = Math.floor(fx) - reach; cx <= Math.floor(fx) + reach; cx++) {
        const solid =
          cx < 0 || cz < 0 || cx >= nx || cz >= nz || cells[cx + cz * nx] === Cell.Solid;
        if (!solid) continue;
        const dx = Math.max(0, cx * cell - x, x - (cx + 1) * cell);
        const dz = Math.max(0, cz * cell + this.z0 - z, z - ((cz + 1) * cell + this.z0));
        depth = Math.max(depth, carRadius - Math.hypot(dx, dz));
      }
    return depth;
  };

  /**
   * Cells a car can stand in (centre of a cell with this much room round it), as a grid walk:
   * the shortest number of cells from `from` to every cell, −1 = unreachable.
   */
  reach(from: { x: number; z: number }, passable: (cx: number, cz: number) => boolean): Int32Array {
    const { nx, nz, cell } = this.ruins;
    const distance = new Int32Array(nx * nz).fill(-1);
    const sx = Math.floor(from.x / cell);
    const sz = Math.floor((from.z - this.z0) / cell);
    const queue = [sx + sz * nx];
    distance[queue[0]] = 0;
    for (let head = 0; head < queue.length; head++) {
      const i = queue[head];
      const x = i % nx;
      const z = (i - x) / nx;
      for (const [dx, dz] of [
        [1, 0],
        [-1, 0],
        [0, 1],
        [0, -1],
      ]) {
        const ax = x + dx;
        const az = z + dz;
        if (ax < 0 || az < 0 || ax >= nx || az >= nz) continue;
        const j = ax + az * nx;
        if (distance[j] >= 0 || !passable(ax, az)) continue;
        distance[j] = distance[i] + 1;
        queue.push(j);
      }
    }
    return distance;
  }

  /** The centre of cell (cx, cz) in the layout's frame. */
  centre(cx: number, cz: number): { x: number; z: number } {
    const { cell } = this.ruins;
    return { x: (cx + 0.5) * cell, z: (cz + 0.5) * cell + this.z0 };
  }
}
