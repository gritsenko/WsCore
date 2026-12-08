import * as THREE from 'three';
import { type CarSpec, type CarState, type Collision } from '../Driving';
import type { CityNpc } from '../net/Wire';
import {
  asphalt,
  Cell,
  Corridor,
  Field,
  makeHighway,
  makeRuins,
  random,
  RoadFrame,
  type Box,
  type Highway,
  type RoadDirection,
  type RoadKind,
  type Ruins,
  type Surface,
} from './RoadLayout';

/**
 * Roadmap day 01 — the grey-road experiment, in `?solo`:
 * `?solo&road=highway|ruins[&dir=north][&zoom=1.3|speed][&load=0..8][&seed=N][&len=N]`.
 * Grey boxes, a stopwatch, the run's numbers in the console and in `localStorage`; R starts
 * again. Nothing of it reaches the server.
 */

/** One finished run, as logged. */
export interface RoadRun {
  road: RoadKind;
  dir: RoadDirection;
  car: number;
  load: number;
  zoom: string;
  seconds: number;
  hits: number;
  /** Share of the time on rubble (the ruins). */
  rubble: number;
  topSpeed: number;
  meanSpeed: number;
  at: string;
}

const runsKey = 'wscore.city.roadRuns';
const grey = (hex: number) => new THREE.MeshLambertMaterial({ color: hex });

/** The zoom asked for: a fixed multiplier of the short side, or steps by speed. */
export function zoomSteps(query: URLSearchParams): number | 'speed' {
  const asked = query.get('zoom');
  if (asked === 'speed') return 'speed';
  const value = Number(asked);
  return Number.isFinite(value) && value >= 0.5 && value <= 3 ? value : 1;
}

/**
 * Which of three zoom steps a speed calls for (the picture scales by whole device pixels, so
 * zoom moves in steps anyway), with some hysteresis so it does not flicker.
 */
export function speedZoom(step: number, speed: number): number {
  if (step < 2 && speed > (step === 0 ? 22 : 28)) return step + 1;
  if (step > 0 && speed < (step === 2 ? 24 : 17)) return step - 1;
  return step;
}
export const zoomFactors = [1, 1.3, 1.6];

/** A loaded car (00-map: each place taken costs acceleration; mass is not in the physics yet). */
export function loadedSpec(spec: CarSpec, load: number): CarSpec {
  const n = Math.min(8, Math.max(0, Math.round(load)));
  return {
    ...spec,
    acceleration: spec.acceleration * (1 - 0.04 * n),
    turn: spec.turn * (1 - 0.02 * n),
  };
}

/** A grey box to draw: centre, bottom `y`, size, turn about the vertical. */
interface BoxItem {
  x: number;
  z: number;
  y?: number;
  w: number;
  h: number;
  d: number;
  turn?: number;
  color: number;
}

interface Dummy {
  id: number;
  lane: number;
  s: number;
  speed: number;
  cruise: number;
  color: number;
}

export class RoadLab {
  readonly kind: RoadKind;
  readonly frame: RoadFrame;
  readonly group = new THREE.Group();
  readonly start: CarState;
  readonly load: number;
  readonly zoom: number | 'speed';
  private readonly highway: Highway | null = null;
  private readonly corridor: Corridor | null = null;
  private readonly ruins: Ruins | null = null;
  private readonly field: Field | null = null;
  private readonly dummies: Dummy[] = [];
  private lastDummies = -1;
  private startedAt = -1;
  private finishedAt = -1;
  private hits = 0;
  private samples = 0;
  private onRubble = 0;
  private speedSum = 0;
  private top = 0;
  private best: number | null = null;

  constructor(private readonly query: URLSearchParams) {
    this.kind = query.get('road') === 'ruins' ? 'ruins' : 'highway';
    this.frame = new RoadFrame(query.get('dir') === 'north' ? 'north' : 'east');
    this.load = Number(query.get('load')) || 0;
    this.zoom = zoomSteps(query);
    const seed = Number(query.get('seed')) || 1;
    const length = Number(query.get('len')) || undefined;
    let local: { x: number; z: number; heading: number };
    if (this.kind === 'highway') {
      this.highway = makeHighway(seed, length);
      this.corridor = new Corridor(this.highway);
      const p = this.corridor.point(8, 6);
      local = { x: p.x, z: p.z, heading: p.heading };
      this.buildHighway(this.highway, this.corridor);
      const rnd = random(seed + 5);
      let id = 1;
      this.highway.lanes.forEach((lane, index) => {
        for (let k = 0; k < 4; k++) {
          const cruise = (lane.way > 0 ? [21, 18.5] : [22, 19])[index % 2] + rnd() * 2;
          this.dummies.push({
            id: id++,
            lane: index,
            s: ((k + rnd() * 0.5) / 4) * (this.highway!.length - 120),
            speed: cruise,
            cruise,
            color: Math.floor(rnd() * 16),
          });
        }
      });
    } else {
      this.ruins = makeRuins(seed, length);
      this.field = new Field(this.ruins);
      local = { x: this.ruins.start.x, z: this.ruins.start.z, heading: Math.PI / 2 };
      this.buildRuins(this.ruins);
    }
    const world = this.frame.toWorld(local.x, local.z);
    this.start = { ...world, heading: this.frame.heading(local.heading), speed: 0, slip: 0 };
    this.group.rotation.y = this.frame.turn;
    try {
      const runs = JSON.parse(localStorage.getItem(runsKey) ?? '[]') as RoadRun[];
      const mine = runs.filter(r => r.road === this.kind && r.dir === this.frame.direction);
      if (mine.length) this.best = Math.min(...mine.map(r => r.seconds));
    } catch {
      /* storage may be off */
    }
  }

  /** The roads' static collision in world coordinates. */
  readonly collision: Collision = (x, z) => {
    const p = this.frame.toLocal(x, z);
    return this.corridor ? this.corridor.depth(p.x, p.z) : this.field!.depth(p.x, p.z);
  };

  readonly surfaceAt = (x: number, z: number): Surface => {
    if (!this.field) return asphalt;
    const p = this.frame.toLocal(x, z);
    return this.field.surface(p.x, p.z);
  };

  /** How far along the road a world point is, 0 … the finish. */
  progress(x: number, z: number): number {
    const p = this.frame.toLocal(x, z);
    if (this.corridor) return this.corridor.locate(p.x, p.z).s - this.highway!.start;
    return p.x - this.ruins!.start.x;
  }

  get distance(): number {
    return this.highway
      ? this.highway.finish - this.highway.start
      : this.ruins!.finish - this.ruins!.start.x;
  }

  /** Where the arrow points: the finish line, straight ahead along the road. */
  target(x: number, z: number): { x: number; z: number } {
    if (this.corridor) {
      const p = this.corridor.point(this.highway!.finish);
      return this.frame.toWorld(p.x, p.z);
    }
    const p = this.frame.toLocal(x, z);
    return this.frame.toWorld(this.ruins!.finish, p.z);
  }

  /** Where the walls are searched (the highway keeps a hint, like the stadium's track). */
  follow(x: number, z: number): void {
    const p = this.frame.toLocal(x, z);
    this.corridor?.follow(p.x, p.z);
  }

  /** The traffic dummies now (the highway): in their lanes, braking behind whatever is ahead. */
  traffic(now: number, car: CarState | undefined): CityNpc[] {
    const corridor = this.corridor;
    if (!corridor) return [];
    const road = this.highway!;
    const dt = this.lastDummies < 0 ? 0 : Math.min(0.2, (now - this.lastDummies) / 1000);
    this.lastDummies = now;
    const span = road.length - 120;
    const own = car ? corridor.locate(...xz(this.frame.toLocal(car.x, car.z))) : null;
    const where = this.dummies.map(d => corridor.dummy(road.lanes[d.lane], 0, d.s, 0));
    const out: CityNpc[] = [];
    this.dummies.forEach((d, i) => {
      const lane = road.lanes[d.lane];
      const here = where[i];
      // The gap to whatever is ahead in the same lane (another dummy or the player's car).
      let gap = Infinity;
      const aheadOf = (s: number) => (s - here.s) * lane.way;
      this.dummies.forEach((o, j) => {
        if (j === i || o.lane !== d.lane) return;
        const a = aheadOf(where[j].s);
        if (a > 0) gap = Math.min(gap, a);
      });
      if (own) {
        const laneHere = corridor.locate(here.x, here.z).lateral;
        const a = aheadOf(own.s);
        if (a > 0 && Math.abs(own.lateral - laneHere) < 3.2) gap = Math.min(gap, a);
      }
      const wanted = gap < 9 ? 0 : gap < 24 ? (d.cruise * (gap - 9)) / 15 : d.cruise;
      d.speed += Math.max(-30 * dt, Math.min(8 * dt, wanted - d.speed));
      d.s = (d.s + d.speed * dt) % span;
      const p = corridor.dummy(lane, 0, d.s, 0);
      const world = this.frame.toWorld(p.x, p.z);
      out.push({
        id: d.id,
        x: world.x,
        z: world.z,
        heading: this.frame.heading(p.heading),
        speed: d.speed,
        color: d.color,
        ghost: false,
      });
    });
    return out;
  }

  hit(impact: number): void {
    if (this.startedAt >= 0 && this.finishedAt < 0 && impact >= 6) this.hits++;
  }

  reset(): void {
    this.startedAt = this.finishedAt = -1;
    this.hits = this.samples = this.onRubble = this.speedSum = this.top = 0;
  }

  /** Advances the stopwatch; the line to show. */
  update(now: number, car: CarState, speed: number): string {
    const done = this.progress(car.x, car.z);
    if (this.startedAt < 0 && Math.hypot(car.x - this.start.x, car.z - this.start.z) > 3)
      this.startedAt = now;
    if (this.startedAt >= 0 && this.finishedAt < 0) {
      this.samples++;
      this.speedSum += speed;
      this.top = Math.max(this.top, speed);
      if (this.surfaceAt(car.x, car.z) !== asphalt) this.onRubble++;
      if (done >= this.distance) {
        this.finishedAt = now;
        this.record((now - this.startedAt) / 1000);
      }
    }
    const name = this.kind === 'highway' ? 'Магистраль' : 'Руины';
    const time =
      this.startedAt < 0
        ? 0
        : ((this.finishedAt < 0 ? now : this.finishedAt) - this.startedAt) / 1000;
    const best = this.best === null ? '' : ` · рекорд ${clock(this.best)}`;
    if (this.finishedAt >= 0)
      return `${name}: финиш ${clock(time)} · удары ${this.hits}${best} · R — ещё раз`;
    const left = Math.max(0, Math.round(this.distance - done));
    return `${name} · ${clock(time)} · до финиша ${left} · удары ${this.hits}${best} · R — заново`;
  }

  private record(seconds: number): void {
    const run: RoadRun = {
      road: this.kind,
      dir: this.frame.direction,
      car: Number(this.query.get('car')) || 0,
      load: this.load,
      zoom: String(this.zoom),
      seconds: Math.round(seconds * 10) / 10,
      hits: this.hits,
      rubble: this.samples ? Math.round((this.onRubble / this.samples) * 100) / 100 : 0,
      topSpeed: Math.round(this.top * 10) / 10,
      meanSpeed: this.samples ? Math.round((this.speedSum / this.samples) * 10) / 10 : 0,
      at: new Date().toISOString(),
    };
    this.best = this.best === null ? run.seconds : Math.min(this.best, run.seconds);
    let runs: RoadRun[] = [];
    try {
      runs = JSON.parse(localStorage.getItem(runsKey) ?? '[]') as RoadRun[];
      runs.push(run);
      localStorage.setItem(runsKey, JSON.stringify(runs.slice(-200)));
    } catch {
      runs = [run];
    }
    console.info('[road] run', run);
    console.table(runs.filter(r => r.road === run.road));
  }

  /** Every run kept on this device (the console: `cityDebug.road.runs()`). */
  runs(): RoadRun[] {
    try {
      return JSON.parse(localStorage.getItem(runsKey) ?? '[]') as RoadRun[];
    } catch {
      return [];
    }
  }

  // ---- the grey scenes ------------------------------------------------------------------------

  /** Grey boxes, in squares of 100 units so that what is off screen is culled. */
  private boxes(list: readonly BoxItem[], shadows = true): void {
    const squares = new Map<string, BoxItem[]>();
    for (const b of list) {
      const key = `${Math.floor(b.x / 100)}:${Math.floor(b.z / 100)}`;
      const square = squares.get(key);
      if (square) square.push(b);
      else squares.set(key, [b]);
    }
    for (const square of squares.values()) this.square(square, shadows);
  }

  private square(list: readonly BoxItem[], shadows: boolean): void {
    const mesh = new THREE.InstancedMesh(
      new THREE.BoxGeometry(1, 1, 1),
      new THREE.MeshLambertMaterial({ color: 0xffffff }),
      list.length
    );
    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const up = new THREE.Vector3(0, 1, 0);
    const colour = new THREE.Color();
    list.forEach((b, i) => {
      q.setFromAxisAngle(up, b.turn ?? 0);
      m.compose(
        new THREE.Vector3(b.x, (b.y ?? 0) + b.h / 2, b.z),
        q,
        new THREE.Vector3(b.w, b.h, b.d)
      );
      mesh.setMatrixAt(i, m);
      mesh.setColorAt(i, colour.setHex(b.color));
    });
    mesh.computeBoundingSphere();
    mesh.castShadow = shadows;
    mesh.receiveShadow = true;
    this.group.add(mesh);
  }

  private plane(
    minX: number,
    maxX: number,
    minZ: number,
    maxZ: number,
    color: number,
    y: number
  ): void {
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(maxX - minX, maxZ - minZ), grey(color));
    mesh.rotation.x = -Math.PI / 2;
    mesh.position.set((minX + maxX) / 2, y, (minZ + maxZ) / 2);
    mesh.receiveShadow = true;
    this.group.add(mesh);
  }

  private buildHighway(road: Highway, corridor: Corridor): void {
    let minX = Infinity;
    let maxX = -Infinity;
    let minZ = Infinity;
    let maxZ = -Infinity;
    for (const [x, z] of road.centre) {
      minX = Math.min(minX, x);
      maxX = Math.max(maxX, x);
      minZ = Math.min(minZ, z);
      maxZ = Math.max(maxZ, z);
    }
    this.plane(minX - 120, maxX + 120, minZ - 120, maxZ + 120, 0x77706a, -0.05);
    // The carriageway: a ribbon along the centre line.
    const positions: number[] = [];
    const index: number[] = [];
    for (let s = 0, k = 0; s <= road.length; s += road.spacing, k++) {
      const l = corridor.point(s, -road.halfWidth);
      const r = corridor.point(s, road.halfWidth);
      positions.push(l.x, 0, l.z, r.x, 0, r.z);
      if (k > 0) index.push(2 * k - 2, 2 * k - 1, 2 * k, 2 * k - 1, 2 * k + 1, 2 * k);
    }
    const ribbon = new THREE.BufferGeometry();
    ribbon.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    ribbon.setIndex(index);
    ribbon.computeVertexNormals();
    const carriageway = new THREE.Mesh(
      ribbon,
      new THREE.MeshLambertMaterial({ color: 0x45423f, side: THREE.DoubleSide })
    );
    carriageway.receiveShadow = true;
    this.group.add(carriageway);

    const items: BoxItem[] = [];
    const flat: BoxItem[] = [];
    for (let s = 0; s < road.length; s += 2) {
      for (const side of [-1, 1]) {
        const p = corridor.point(s + 1, side * (road.halfWidth + 0.35));
        items.push({ x: p.x, z: p.z, w: 0.5, h: 0.8, d: 2.05, turn: -p.heading, color: 0x9a948c });
      }
    }
    for (let s = 0; s < road.length; s += 8) {
      // A centre line and the lanes' dashes.
      const c = corridor.point(s + 2, 0);
      flat.push({
        x: c.x,
        z: c.z,
        y: 0.01,
        w: 0.25,
        h: 0.02,
        d: 4,
        turn: -c.heading,
        color: 0xd8b04a,
      });
      for (const lateral of [-8.5, 7.5]) {
        const p = corridor.point(s + 2, lateral);
        flat.push({
          x: p.x,
          z: p.z,
          y: 0.01,
          w: 0.2,
          h: 0.02,
          d: 3,
          turn: -p.heading,
          color: 0xcfcac2,
        });
      }
    }
    for (let s = 0; s <= road.length; s += 100) {
      // Distance posts: speed is read from them; every 500 a taller one.
      const p = corridor.point(s, road.halfWidth + 2.2);
      const big = s % 500 === 0;
      items.push({
        x: p.x,
        z: p.z,
        w: 0.6,
        h: big ? 7 : 3.5,
        d: 0.6,
        color: big ? 0xe07a3a : 0xbdb6ad,
      });
    }
    for (const s of [road.start, road.finish]) {
      for (let lateral = -road.halfWidth + 1; lateral < road.halfWidth; lateral += 2) {
        const p = corridor.point(s, lateral + 0.5);
        flat.push({
          x: p.x,
          z: p.z,
          y: 0.01,
          w: 1,
          h: 0.02,
          d: 1,
          turn: -p.heading,
          color: (lateral | 0) % 4 === 1 ? 0xffffff : 0x202020,
        });
      }
    }
    for (const b of road.boxes) items.push(boxItem(b, 0x6f6a8a));
    this.boxes(items);
    this.boxes(flat, false);
  }

  private buildRuins(ruins: Ruins): void {
    const { cell, nx, nz, cells, heights } = ruins;
    const z0 = -(nz * cell) / 2;
    this.plane(-80, nx * cell + 80, z0 - 80, -z0 + 80, 0x3a3842, -0.05);
    // In strips of `strip` columns (so what is off screen is culled), every row's run of
    // like cells merged into one box: a few thousand boxes instead of forty thousand.
    const strip = 25;
    const tint = random(9);
    const colourOf = (kind: Cell) =>
      kind === Cell.Track
        ? 0x5c5852
        : kind === Cell.Tunnel
          ? 0x262423
          : kind === Cell.Deck
            ? 0x8a8e92
            : tint() < 0.5
              ? 0xb8a586
              : 0xae9b7c;
    const floor: BoxItem[] = [];
    for (let from = 0; from < nx; from += strip) {
      const to = Math.min(nx, from + strip);
      const blocks: BoxItem[] = [];
      const tiles: BoxItem[] = [];
      for (let cz = 0; cz < nz; cz++) {
        const z = (cz + 0.5) * cell + z0;
        for (let cx = from; cx < to;) {
          const kind = cells[cx + cz * nx] as Cell;
          let end = cx + 1;
          while (end < to && cells[end + cz * nx] === kind) end++;
          const x = ((cx + end) / 2) * cell;
          const w = (end - cx) * cell;
          if (kind === Cell.Solid) {
            // Dark, cool walls over a light, warm floor: the way through reads at a glance.
            const g = 0x34 + Math.floor(tint() * 0x14);
            const color = (g << 16) | ((g + 2) << 8) | (g + 14);
            blocks.push({ x, z, w, h: heights[cx + cz * nx], d: cell, color });
          } else tiles.push({ x, z, y: -0.04, w, h: 0.04, d: cell, color: colourOf(kind) });
          cx = end;
        }
      }
      this.boxes(blocks);
      this.boxes(tiles, false);
    }
    for (let cz = 1; cz < nz - 1; cz++) {
      const z = (cz + 0.5) * cell + z0;
      floor.push({
        x: ruins.finish,
        z,
        y: 0,
        w: 1,
        h: 0.03,
        d: cell,
        color: cz % 2 ? 0xffffff : 0x202020,
      });
    }
    this.boxes(floor, false);
  }
}

const boxItem = (b: Box, color: number) => ({
  x: b.x,
  z: b.z,
  w: b.width,
  h: b.height,
  d: b.depth,
  color,
});
const xz = (p: { x: number; z: number }): [number, number] => [p.x, p.z];
const clock = (seconds: number) => {
  const m = Math.floor(seconds / 60);
  const s = seconds - m * 60;
  return `${m}:${s.toFixed(1).padStart(4, '0')}`;
};
