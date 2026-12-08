import track from '../../../../WsServer/WsServer/Games/City/Stadium.json';
import type { MeshData, Palette } from '../../voxel/Mesher';
import { hash3, VoxelModel, voxelSize } from '../../voxel/VoxelModel';
import { hiddenBehind } from '../Camera';
import { letters, textWidth } from '../world/Buildings';
import {
  meshScene,
  outskirts,
  sceneChunk,
  sharedPlacer,
  type Placed,
  type SceneGround,
  type Zone,
} from '../world/CityWorld';
import { cityPalette, M } from '../world/Materials';
import { barrierModel, containerModel, lampModel, lampReach, wallModel } from '../world/Props';

/** Stadium.json (made by tools/city/stadium.mjs): the track the server races on. */
export interface StadiumTrack {
  /** Half the track's width: the walls stand this far from the centre line. */
  halfWidth: number;
  length: number;
  /** The closed centre line, [x, z] every ~2 units, from the start line on. */
  centre: [number, number][];
  /** The start slots; heading 0 = −z, π/2 = +x. */
  grid: { x: number; z: number; heading: number }[];
  checkpoints: number[];
  bonuses: { x: number; z: number; kind: number }[];
  bounds: Zone;
  stands: { x: number; z: number; width: number; depth: number; height: number }[];
  lights: { x: number; z: number }[];
}

export const stadiumTrack = track as StadiumTrack;

export interface StadiumMeshes {
  chunks: MeshData[];
  /** What may hide a car on the track (the start gantry): drawn with the car's silhouette. */
  occluders: MeshData[];
  /** Height of the ground surface (asphalt, run-off, wall tops) at a world point. */
  groundTop(x: number, z: number): number;
}

const half = stadiumTrack.halfWidth;
/** How far round the centre line the distance field is kept. */
const reach = half + 3.5;
/** The walls' thickness beyond the track's edge, by kind. */
const wallDepth = { concrete: 0.75, tyres: 1, rail: 0.5 } as const;
/** Ground heights in voxels: the asphalt, the run-off, a wall's top. */
const asphalt = 1;
const runOff = 2;
const wallTop = 5;
/** Curvature (1 / radius) above which a stretch counts as a bend. */
const bend = 1 / 60;
const sharpBend = 1 / 42;

// Column kinds: how a column's layers below its top are made.
const enum Kind {
  Plain,
  Tyres,
  Rail,
}

/** The track's centre line measured: arc length at each sample, headings, bends. */
const line = (() => {
  const { centre } = stadiumTrack;
  const n = centre.length;
  const at: number[] = [0];
  const heading: number[] = [];
  for (let i = 0; i < n; i++) {
    const [ax, az] = centre[i];
    const [bx, bz] = centre[(i + 1) % n];
    at.push(at[i] + Math.hypot(bx - ax, bz - az));
    heading.push(Math.atan2(bx - ax, -(bz - az)));
  }
  const total = at[n];
  // Signed curvature: > 0 turns right (clockwise on the screen), smoothed over ±4 samples.
  const raw = heading.map((h, i) => {
    const next = heading[(i + 1) % n];
    const turn = Math.atan2(Math.sin(next - h), Math.cos(next - h));
    return turn / (at[i + 1] - at[i]);
  });
  const curvature = raw.map((_, i) => {
    let sum = 0;
    for (let k = -4; k <= 4; k++) sum += raw[(i + k + n) % n];
    return sum / 9;
  });
  return { n, at, heading, total, curvature };
})();

const sampleAt = (along: number) =>
  Math.min(line.n - 1, Math.max(0, Math.floor((along / line.total) * line.n)));

/** Which wall a stretch has on a side: tyres outside the bends, a rail inside the straights. */
function wallKind(along: number, lateral: number): keyof typeof wallDepth {
  const k = line.curvature[sampleAt(along)];
  const outer = (k > 0 && lateral < 0) || (k < 0 && lateral > 0);
  if (Math.abs(k) > sharpBend && outer) return 'tyres';
  if (Math.abs(k) < 1 / 150 && lateral > 0) return 'rail';
  return 'concrete';
}

/** The ground of the stadium: the track, its walls, the run-off and beyond, as columns. */
class StadiumGround implements SceneGround {
  readonly sx: number;
  readonly sz: number;
  readonly x0: number;
  readonly z0: number;
  readonly height: Uint8Array;
  readonly top: Uint8Array;
  readonly side: Uint8Array;
  readonly kind: Uint8Array;
  readonly bits: Uint8Array;
  /** Distance to the centre line (Infinity beyond `reach`), arc length and signed offset there. */
  readonly dist: Float32Array;
  readonly along: Float32Array;
  readonly lateral: Float32Array;
  /** Inside the loop of the track (the infield). */
  readonly inside: Uint8Array;

  constructor(extent: Zone) {
    this.x0 = extent.minX;
    this.z0 = extent.minZ;
    this.sx = Math.round((extent.maxX - extent.minX) / voxelSize);
    this.sz = Math.round((extent.maxZ - extent.minZ) / voxelSize);
    const cells = this.sx * this.sz;
    this.height = new Uint8Array(cells);
    this.top = new Uint8Array(cells);
    this.side = new Uint8Array(cells);
    this.kind = new Uint8Array(cells);
    this.bits = new Uint8Array(cells);
    this.dist = new Float32Array(cells).fill(Infinity);
    this.along = new Float32Array(cells);
    this.lateral = new Float32Array(cells);
    this.inside = new Uint8Array(cells);
    this.measure();
    this.fillInside();
    this.paint();
  }

  vx(x: number): number {
    return Math.floor((x - this.x0) / voxelSize);
  }
  vz(z: number): number {
    return Math.floor((z - this.z0) / voxelSize);
  }
  wx(vx: number): number {
    return this.x0 + (vx + 0.5) * voxelSize;
  }
  wz(vz: number): number {
    return this.z0 + (vz + 0.5) * voxelSize;
  }
  /** The column at a world point, or −1 off the map. */
  at(x: number, z: number): number {
    const vx = this.vx(x);
    const vz = this.vz(z);
    return vx < 0 || vz < 0 || vx >= this.sx || vz >= this.sz ? -1 : vx + vz * this.sx;
  }
  distAt(x: number, z: number): number {
    const i = this.at(x, z);
    return i < 0 ? Infinity : this.dist[i];
  }

  /** The distance field: each segment of the centre line stamps the columns round it. */
  private measure(): void {
    const { centre } = stadiumTrack;
    for (let s = 0; s < line.n; s++) {
      const [ax, az] = centre[s];
      const [bx, bz] = centre[(s + 1) % line.n];
      const dx = bx - ax;
      const dz = bz - az;
      const length2 = dx * dx + dz * dz;
      const length = Math.sqrt(length2);
      const fromX = Math.max(0, this.vx(Math.min(ax, bx) - reach));
      const toX = Math.min(this.sx - 1, this.vx(Math.max(ax, bx) + reach));
      const fromZ = Math.max(0, this.vz(Math.min(az, bz) - reach));
      const toZ = Math.min(this.sz - 1, this.vz(Math.max(az, bz) + reach));
      for (let vz = fromZ; vz <= toZ; vz++) {
        const pz = this.wz(vz) - az;
        for (let vx = fromX; vx <= toX; vx++) {
          const px = this.wx(vx) - ax;
          const t = Math.max(0, Math.min(1, (px * dx + pz * dz) / length2));
          const ex = px - dx * t;
          const ez = pz - dz * t;
          const d = Math.sqrt(ex * ex + ez * ez);
          const i = vx + vz * this.sx;
          if (d >= this.dist[i] || d > reach) continue;
          this.dist[i] = d;
          this.along[i] = line.at[s] + t * length;
          // The right of the direction of travel (−dz, dx) is positive.
          this.lateral[i] = Math.sign((-dz * px + dx * pz) / length) * d;
        }
      }
    }
  }

  /** The infield: inside the centre line's loop, by crossings along each row. */
  private fillInside(): void {
    const { centre } = stadiumTrack;
    const crossings: number[] = [];
    for (let vz = 0; vz < this.sz; vz++) {
      const z = this.wz(vz);
      crossings.length = 0;
      for (let s = 0; s < line.n; s++) {
        const [ax, az] = centre[s];
        const [bx, bz] = centre[(s + 1) % line.n];
        if (az <= z === bz <= z) continue;
        crossings.push(ax + ((z - az) / (bz - az)) * (bx - ax));
      }
      crossings.sort((a, b) => a - b);
      for (let c = 0; c + 1 < crossings.length; c += 2) {
        const from = Math.max(0, this.vx(crossings[c]) + 1);
        const to = Math.min(this.sx - 1, this.vx(crossings[c + 1]));
        this.inside.fill(1, from + vz * this.sx, to + vz * this.sx + 1);
      }
    }
  }

  private paint(): void {
    for (let vz = 0; vz < this.sz; vz++) {
      for (let vx = 0; vx < this.sx; vx++) {
        const i = vx + vz * this.sx;
        const d = this.dist[i];
        if (d < half) {
          this.height[i] = asphalt;
          this.side[i] = M.Asphalt;
          this.top[i] = trackMark(vx, vz, this.along[i], this.lateral[i]);
          continue;
        }
        const along = this.along[i];
        const lateral = this.lateral[i];
        const wall = d < reach ? wallKind(along, lateral) : 'concrete';
        if (d < half + wallDepth[wall]) {
          this.wall(i, wall, along, d);
          continue;
        }
        this.height[i] = runOff;
        this.side[i] = M.Dirt;
        // A gravel trap outside the sharp bends, plain yard elsewhere.
        const k = d < reach ? line.curvature[sampleAt(along)] : 0;
        const trap = d < half + 4.5 && Math.abs(k) > bend && k * lateral < 0;
        const h = hash3(vx, 0, vz);
        const patch =
          hash3(vx >> 4, 3, vz >> 4) * 0.55 + hash3((vx + 3) >> 2, 4, (vz + 5) >> 2) * 0.45;
        this.top[i] = trap
          ? h < 0.5
            ? M.GravelDark
            : M.Debris
          : patch > 0.74
            ? M.GravelDark
            : patch < 0.22
              ? M.Dirt
              : M.Gravel;
        if (!trap && h < 0.006) this.bits[i] = h < 0.0015 ? M.Scrap : M.Debris;
      }
    }
  }

  private wall(i: number, wall: keyof typeof wallDepth, along: number, d: number): void {
    const into = d - half;
    if (wall === 'concrete') {
      // Jersey blocks three units long, a dark joint between them, a hazard-striped top.
      const joint = along % 3 < 0.25;
      this.height[i] = wallTop;
      this.side[i] = joint ? M.ConcreteDark : hash3(i, 1, 2) < 0.1 ? M.ConcreteDark : M.Concrete;
      this.top[i] = joint ? M.ConcreteDark : Math.floor(along / 1.5) % 2 ? M.Hazard : M.HazardBlack;
      return;
    }
    if (wall === 'tyres') {
      // Stacks of tyres one unit across, their top tyre painted red or white.
      const stack = Math.floor(along);
      const u = (along % 1) - 0.5;
      const v = into - 0.5;
      const r = Math.hypot(u, v);
      if (r > 0.5) {
        this.height[i] = runOff;
        this.side[i] = M.Dirt;
        this.top[i] = M.GravelDark;
        return;
      }
      this.kind[i] = Kind.Tyres;
      this.height[i] = r < 0.2 ? wallTop - 2 : wallTop;
      this.top[i] = r < 0.2 ? M.Tire : stack % 2 ? M.StripeRed : M.Checker;
      return;
    }
    // A rusty rail on posts; the posts every 2.5, the footing a concrete curb.
    const post = along % 2.5 < 0.25;
    if (post) {
      this.height[i] = wallTop + 1;
      this.side[i] = M.MetalDark;
      this.top[i] = M.Hazard;
    } else if (into < 0.25) {
      this.kind[i] = Kind.Rail;
      this.height[i] = wallTop;
      this.top[i] = M.Metal;
    } else {
      this.height[i] = runOff;
      this.side[i] = M.Concrete;
      this.top[i] = M.Concrete;
    }
  }

  /** Repaints the top of track columns round a world point (the grid, the bonus spots). */
  stamp(x: number, z: number, radius: number, paint: (dx: number, dz: number) => M | 0): void {
    for (let vz = this.vz(z - radius); vz <= this.vz(z + radius); vz++) {
      for (let vx = this.vx(x - radius); vx <= this.vx(x + radius); vx++) {
        if (vx < 0 || vz < 0 || vx >= this.sx || vz >= this.sz) continue;
        const i = vx + vz * this.sx;
        if (this.height[i] !== asphalt) continue;
        const material = paint(this.wx(vx) - x, this.wz(vz) - z);
        if (material) this.top[i] = material;
      }
    }
  }

  /** Paves the ground under a box (stands, the pits), with an apron round it. */
  footprint(zone: Zone, top: M, apron = 1): void {
    for (let vz = this.vz(zone.minZ - apron); vz < this.vz(zone.maxZ + apron); vz++) {
      for (let vx = this.vx(zone.minX - apron); vx < this.vx(zone.maxX + apron); vx++) {
        if (vx < 0 || vz < 0 || vx >= this.sx || vz >= this.sz) continue;
        const i = vx + vz * this.sx;
        if (this.height[i] !== runOff || this.kind[i] !== Kind.Plain) continue;
        this.top[i] = hash3(i, 9, 0) < 0.14 ? M.ConcreteDark : top;
        this.side[i] = M.Concrete;
        this.bits[i] = 0;
      }
    }
  }

  /** A lamp's warm pool on the ground. */
  light(x: number, z: number, radius: number): void {
    for (let vz = this.vz(z - radius); vz <= this.vz(z + radius); vz++) {
      for (let vx = this.vx(x - radius); vx <= this.vx(x + radius); vx++) {
        if (vx < 0 || vz < 0 || vx >= this.sx || vz >= this.sz) continue;
        const d = Math.hypot(this.wx(vx) - x, this.wz(vz) - z) / radius;
        if (d > 1 || hash3(vx, 17, vz) < d * d * 1.1) continue;
        const i = vx + vz * this.sx;
        const top = this.top[i];
        if (top === M.Asphalt || top === M.AsphaltPatch) this.top[i] = M.AsphaltLit;
        else if (top === M.Concrete || top === M.Paving) this.top[i] = M.PavingLit;
      }
    }
  }

  tile(tx: number, tz: number, size: number): VoxelModel {
    const model = new VoxelModel(size, wallTop + 2, size);
    for (let z = 0; z < size; z++) {
      for (let x = 0; x < size; x++) {
        const i = tx + x + (tz + z) * this.sx;
        const h = this.height[i];
        const kind = this.kind[i];
        const side = this.side[i];
        for (let y = 0; y < h - 1; y++) {
          const material =
            kind === Kind.Tyres
              ? y % 2
                ? M.Tire
                : M.CarTrim
              : kind === Kind.Rail
                ? y < 2
                  ? M.Concrete
                  : y === 2
                    ? 0
                    : M.Rust
                : side;
          if (material) model.set(x, y, z, material);
        }
        model.set(x, h - 1, z, this.top[i]);
        if (this.bits[i]) model.set(x, h, z, this.bits[i]);
      }
    }
    return model;
  }
}

/** The asphalt's paint at a column: the start line, kerbs, lines, rubber, patches. */
function trackMark(vx: number, vz: number, along: number, lateral: number): M {
  const across = Math.abs(lateral);
  const fromStart = along > line.total / 2 ? along - line.total : along;
  const patch = hash3(vx >> 3, 5, vz >> 3) < 0.05 ? M.AsphaltPatch : M.Asphalt;
  const worn = (paint: M) => (hash3(vx, 23, vz) < 0.08 ? patch : paint);
  // The start / finish line: a chequered band across.
  if (Math.abs(fromStart) < 0.75) {
    return (Math.floor(fromStart / 0.5) + Math.floor(lateral / 0.5)) & 1
      ? M.CheckerBlack
      : M.Checker;
  }
  const k = line.curvature[sampleAt(along)];
  // Kerbs in the bends, a white edge line along the straights.
  if (across >= half - 0.75) {
    if (Math.abs(k) > bend) return Math.floor(along) % 2 ? M.Hazard : M.HazardBlack;
    return along % 12 < 0.75 ? M.Grate : patch;
  }
  if (across >= half - 1.25 && Math.abs(k) <= bend) return worn(M.LineWhite);
  // The dashed centre line.
  if (across < 0.2 && along % 4 < 2) return worn(M.LineWhite);
  // Rubber on the racing line through the bends: two wheels' worth, in streaks.
  if (Math.abs(k) > 1 / 80) {
    const racing = Math.max(-5, Math.min(5, k * 110));
    const wheel = Math.min(Math.abs(lateral - racing - 0.8), Math.abs(lateral - racing + 0.8));
    if (
      wheel < 0.16 &&
      hash3(Math.floor(along / 3), 31, Math.sign(lateral)) < 0.7 &&
      hash3(vx, 32, vz) < 0.85
    )
      return M.TyreMark;
  }
  // Standing water here and there.
  const wet =
    hash3(vx >> 4, 21, vz >> 4) * 0.6 + hash3(vx >> 2, 22, vz >> 2) * 0.4 < 0.06 &&
    across > half - 3;
  return wet ? M.Puddle : patch;
}

/** Builds the stadium from Stadium.json as voxels and meshes it in chunks. */
export function buildStadium(palette: Palette = cityPalette()): StadiumMeshes {
  const { bounds, stands, lights, grid, bonuses, centre } = stadiumTrack;
  // The wall round it all: the bounds and the stands, with room to walk.
  const perimeter: Zone = { ...bounds };
  for (const stand of stands) {
    perimeter.minX = Math.min(perimeter.minX, stand.x - stand.width / 2);
    perimeter.maxX = Math.max(perimeter.maxX, stand.x + stand.width / 2);
    perimeter.minZ = Math.min(perimeter.minZ, stand.z - stand.depth / 2);
    perimeter.maxZ = Math.max(perimeter.maxZ, stand.z + stand.depth / 2);
  }
  for (const light of lights) {
    perimeter.minX = Math.min(perimeter.minX, light.x - 1);
    perimeter.maxX = Math.max(perimeter.maxX, light.x + 1);
    perimeter.minZ = Math.min(perimeter.minZ, light.z - 1);
    perimeter.maxZ = Math.max(perimeter.maxZ, light.z + 1);
  }
  perimeter.minX = Math.floor(perimeter.minX - 3);
  perimeter.maxX = Math.ceil(perimeter.maxX + 3);
  perimeter.minZ = Math.floor(perimeter.minZ - 3);
  perimeter.maxZ = Math.ceil(perimeter.maxZ + 3);
  // The drawn world: the city beyond the wall too, in whole chunks.
  const chunkWorld = sceneChunk * voxelSize;
  const margin = 36;
  const extent: Zone = {
    minX: Math.floor((perimeter.minX - margin) / chunkWorld) * chunkWorld,
    maxX: Math.ceil((perimeter.maxX + margin) / chunkWorld) * chunkWorld,
    minZ: Math.floor((perimeter.minZ - margin) / chunkWorld) * chunkWorld,
    maxZ: Math.ceil((perimeter.maxZ + margin) / chunkWorld) * chunkWorld,
  };
  const ground = new StadiumGround(extent);
  const placed: Placed[] = [];
  const instance = sharedPlacer(palette, placed);
  const vx = (x: number) => ground.vx(x);
  const vz = (z: number) => ground.vz(z);
  /** Nothing of this box (h tall) hides the track from the camera or stands on it. */
  const clearOfTrack = (x: number, z: number, width: number, depth: number, height: number) => {
    const behind = hiddenBehind(height) + 0.5;
    for (let px = x - width / 2 - 0.5; px <= x + width / 2 + 0.5; px += 0.5)
      for (let pz = z - depth / 2 - behind; pz <= z + depth / 2 + 0.5; pz += 0.5)
        if (ground.distAt(px, pz) < half + 1.5) return false;
    return true;
  };
  const taken: Zone[] = [];
  const free = (zone: Zone) =>
    !taken.some(
      t => zone.minX < t.maxX && zone.maxX > t.minX && zone.minZ < t.maxZ && zone.maxZ > t.minZ
    ) &&
    zone.minX > perimeter.minX + 1 &&
    zone.maxX < perimeter.maxX - 1 &&
    zone.minZ > perimeter.minZ + 1 &&
    zone.maxZ < perimeter.maxZ - 1;
  const box = (x: number, z: number, width: number, depth: number): Zone => ({
    minX: x - width / 2,
    maxX: x + width / 2,
    minZ: z - depth / 2,
    maxZ: z + depth / 2,
  });

  // ---- the track's paint: the grid's boxes, the bonus spots -------------------------------
  for (const slot of grid) {
    const fx = Math.sin(slot.heading);
    const fz = -Math.cos(slot.heading);
    ground.stamp(slot.x, slot.z, 3, (dx, dz) => {
      const ahead = dx * fx + dz * fz;
      const right = dx * -fz + dz * fx;
      const front = Math.abs(ahead - 2.4) < 0.15 && Math.abs(right) < 1.4;
      const sides = Math.abs(Math.abs(right) - 1.3) < 0.13 && ahead > 1 && ahead < 2.5;
      return front || sides ? M.LineWhite : 0;
    });
  }
  for (const bonus of bonuses) {
    ground.stamp(bonus.x, bonus.z, 1.4, (dx, dz) => {
      const r = Math.hypot(dx, dz);
      return r > 1.05 && r < 1.3 ? M.Grate : 0;
    });
  }

  // ---- the start gantry: thin posts outside the walls, a high thin beam with lights -------
  {
    const [sx, sz] = centre[0];
    const h = line.heading[0];
    const fx = Math.sin(h);
    const fz = -Math.cos(h);
    const span = half + 1.75;
    const size = Math.ceil(((span + 1) * 2) / voxelSize);
    const model = new VoxelModel(size, 30, size);
    const c = size >> 1;
    const put = (lat: number, ahead: number, y0: number, y1: number, material: M) => {
      const x = c + Math.round((-fz * lat + fx * ahead) / voxelSize);
      const z = c + Math.round((fx * lat + fz * ahead) / voxelSize);
      model.box(x, y0, z, x, y1, z, material);
    };
    const beam = 24;
    // Two units short of the line, over the front of the grid: the line itself stays in view.
    const back = -2;
    for (let lat = -span; lat <= span; lat += voxelSize / 2) {
      const band = Math.floor((lat + span) / 0.75) % 2 ? M.Hazard : M.HazardBlack;
      put(lat, back - 0.125, beam, beam, M.MetalDark);
      put(lat, back + 0.125, beam, beam, M.MetalDark);
      put(lat, back - 0.125, beam + 1, beam + 1, band);
      put(lat, back + 0.125, beam + 1, beam + 1, band);
    }
    for (const side of [-1, 1]) {
      for (const [dl, da] of [
        [0, -0.125],
        [0, 0.125],
        [0.25, -0.125],
        [0.25, 0.125],
      ]) {
        const lat = side * (span + dl);
        put(lat, back + da, 0, beam - 1, M.MetalDark);
        put(lat, back + da, 0, 3, M.Hazard);
        put(lat, back + da, 2, 2, M.HazardBlack);
      }
    }
    // The start lights hanging under the beam, facing the grid.
    for (let lat = -6; lat <= 6; lat += 2) {
      put(lat, back - 0.375, beam - 1, beam - 1, M.MetalDark);
      put(lat, back - 0.375, beam - 2, beam - 2, Math.abs(lat) < 3 ? M.WarningLight : M.NeonGreen);
    }
    placed.push({ model, x: vx(sx) - c, y: runOff, z: vz(sz) - c, occluder: true });
  }

  // ---- the stands, the floodlights, the perimeter -----------------------------------------
  for (const [index, stand] of stands.entries()) {
    const look: Look =
      stand.width >= stand.depth ? (stand.z < 0 ? '+z' : '-z') : stand.x < 0 ? '+x' : '-x';
    const model = standModel(stand, look, index);
    placed.push({
      model,
      x: vx(stand.x - stand.width / 2),
      y: runOff,
      z: vz(stand.z - stand.depth / 2),
    });
    const zone = box(stand.x, stand.z, stand.width, stand.depth);
    ground.footprint(zone, M.Concrete, 1.5);
    taken.push(box(stand.x, stand.z, stand.width + 3, stand.depth + 3));
  }
  for (const light of lights) {
    const facing = light.z < 0 ? 1 : -1;
    instance(
      `floodlight${facing}`,
      () => floodlightModel(facing),
      vx(light.x),
      runOff,
      vz(light.z)
    );
    ground.footprint(box(light.x, light.z, 2, 2), M.ConcreteDark, 0.5);
    taken.push(box(light.x, light.z, 4, 4));
  }
  placed.push(...perimeterWall(perimeter, vx, vz));

  // ---- neon boards behind the outer wall of the north stretches ---------------------------
  {
    const words = ['ГОНКА', 'ТУРБО', 'НЕОН-ШИНЫ', 'НИТРО', 'МОТОР-БАР', 'СТАРТ'];
    const colors = [M.NeonPink, M.NeonCyan, M.NeonAmber, M.NeonGreen];
    let next = 0;
    let along = 10;
    while (along < line.total - 10) {
      const s = sampleAt(along);
      const h = line.heading[s];
      // Going east: the left side is north; outside the loop there.
      const [cx, cz] = centre[s];
      const north = Math.sin(h) > 0.93;
      const outside = !ground.inside[Math.max(0, ground.at(cx, cz - half - 3))];
      if (!north || !outside) {
        along += 2;
        continue;
      }
      const word = words[next % words.length];
      const width = (textWidth(word, 2) + 10) * voxelSize;
      // Back off north until the whole board clears the wall.
      let z = cz - half - 2.4;
      const clear = () => {
        for (let px = cx - width / 2 - 0.5; px <= cx + width / 2 + 0.5; px += 0.25)
          if (ground.distAt(px, z + 0.5) < half + 2.25) return false;
        return true;
      };
      while (!clear() && z > cz - half - 7) z -= 0.25;
      const deep = (boardRows + 2) * voxelSize;
      const zone = box(cx, z - deep / 2, width + 1, deep + 0.5);
      if (clear() && free(zone)) {
        const model = boardModel(word, colors[next % colors.length]);
        placed.push({
          model,
          x: vx(cx) - (model.sx >> 1),
          y: runOff,
          z: vz(z) - model.sz + 1,
        });
        taken.push(zone);
        next++;
        along += width + 8;
      } else along += 2;
    }
  }

  // ---- the pits: a low row of boxes in the infield, near the start ------------------------
  {
    const [sx, sz] = centre[0];
    const width = 24;
    const depth = 4;
    const apron = 5;
    let best: { x: number; z: number; score: number } | null = null;
    for (let z = sz; z < sz + 80; z += 1)
      for (let x = sx - 60; x <= sx + 60; x += 2) {
        const i = ground.at(x, z);
        if (i < 0 || !ground.inside[i]) continue;
        if (!clearOfTrack(x, z + apron / 2, width + 2, depth + apron + 2, 4)) continue;
        const score = Math.abs(x - sx) + Math.abs(z - sz) * 2;
        if (!best || score < best.score) best = { x, z, score };
      }
    if (best) {
      const { x, z } = best;
      const model = pitModel(width, depth);
      placed.push({
        model,
        x: vx(x) - (model.sx >> 1),
        y: runOff,
        z: vz(z - depth / 2),
      });
      ground.footprint(box(x, z + apron / 2, width + 1, depth + apron), M.Concrete, 0.5);
      // A box per bay on the pad in front, hazard paint along the pad's edge.
      const padZ = z + depth / 2;
      for (let vz0 = vz(padZ); vz0 < vz(padZ + apron); vz0++)
        for (let vx0 = vx(x - width / 2); vx0 < vx(x + width / 2); vx0++) {
          const i = vx0 + vz0 * ground.sx;
          const a = ground.wx(vx0) - (x - width / 2);
          const b = ground.wz(vz0) - padZ;
          if (b > apron - 0.5)
            ground.top[i] = Math.floor((a + b) / 0.75) % 2 ? M.Hazard : M.HazardBlack;
          else if (a % 4 < 0.25 && b < apron - 1) ground.top[i] = M.LineYellow;
        }
      ground.light(x - 6, padZ + 2, 3.5);
      ground.light(x + 6, padZ + 2, 3.5);
      taken.push(box(x, z + apron / 2, width + 2, depth + apron + 1));
    }
  }

  // ---- props round the track: containers, blocks, drums, tyre piles, lamps ----------------
  const props = [
    { key: 'containerx', width: 6, depth: 2.5, height: 2.5 },
    { key: 'barrierx', width: 3, depth: 1, height: 1 },
    { key: 'barrierz', width: 1, depth: 3, height: 1 },
    { key: 'drums', width: 2, depth: 2, height: 1.25 },
    { key: 'tyres', width: 1.5, depth: 1.5, height: 1.25 },
    { key: 'lamp', width: 1, depth: 1, height: 5.5 },
  ] as const;
  for (let gz = perimeter.minZ + 4; gz < perimeter.maxZ - 4; gz += 7) {
    for (let gx = perimeter.minX + 4; gx < perimeter.maxX - 4; gx += 7) {
      if (hash3(gx, 40, gz) > 0.22) continue;
      const x = gx + Math.round(hash3(gx, 41, gz) * 8) * 0.25;
      const z = gz + Math.round(hash3(gx, 42, gz) * 8) * 0.25;
      const prop = props[Math.floor(hash3(gx, 43, gz) * props.length)];
      const zone = box(x, z, prop.width + 1, prop.depth + 1);
      if (!free(zone) || !clearOfTrack(x, z, prop.width, prop.depth, prop.height)) continue;
      taken.push(zone);
      const at = [vx(x), runOff, vz(z)] as const;
      switch (prop.key) {
        case 'containerx': {
          const color = [M.ContainerRed, M.ContainerBlue, M.ContainerGreen, M.ContainerOrange][
            Math.floor(hash3(gx, 44, gz) * 4)
          ];
          instance(`container${color}`, () => containerModel('x', color), ...at);
          ground.footprint(zone, M.Concrete, 0.25);
          break;
        }
        case 'barrierx':
          instance('barrierx', () => barrierModel('x'), ...at);
          break;
        case 'barrierz':
          instance('barrierz', () => barrierModel('z'), ...at);
          break;
        case 'drums':
          instance('drums', drumsModel, ...at);
          break;
        case 'tyres':
          instance('tyres', tyrePileModel, ...at);
          break;
        case 'lamp': {
          const facing = Math.floor(hash3(gx, 45, gz) * 4);
          instance(`lamp${facing}`, () => lampModel(facing), ...at);
          const [dx, dz] = [
            [1, 0],
            [0, 1],
            [-1, 0],
            [0, -1],
          ][facing];
          ground.light(x + dx * lampReach * voxelSize, z + dz * lampReach * voxelSize, 4.2);
          break;
        }
      }
    }
  }

  // ---- the dark city beyond the wall ------------------------------------------------------
  const keepOut: Zone = {
    minX: perimeter.minX - 4,
    maxX: perimeter.maxX + 4,
    minZ: perimeter.minZ - 4,
    maxZ: perimeter.maxZ + 4,
  };
  // Only as far as the camera can see from the track.
  const seen: Zone = {
    minX: perimeter.minX - 28,
    maxX: perimeter.maxX + 28,
    minZ: perimeter.minZ - 28,
    maxZ: perimeter.maxZ + 20,
  };
  for (const block of outskirts(keepOut, perimeter.maxZ, perimeter.minZ, seen)) {
    instance(block.key, block.make, vx(block.x), runOff, vz(block.z));
  }

  return {
    ...meshScene(ground, placed, palette),
    groundTop: (x, z) => {
      const i = ground.at(x, z);
      return i < 0 ? 0 : ground.height[i] * voxelSize;
    },
  };
}

/** The wall round the stadium: concrete with a hazard-striped top (the city's wall). */
function perimeterWall(zone: Zone, vx: (x: number) => number, vz: (z: number) => number): Placed[] {
  const thick = 3;
  const lengthX = vx(zone.maxX) - vx(zone.minX) + thick * 2;
  const lengthZ = vz(zone.maxZ) - vz(zone.minZ) + thick * 2;
  return [
    {
      model: wallModel('x', lengthX),
      x: vx(zone.minX) - thick,
      y: runOff,
      z: vz(zone.minZ) - thick,
    },
    { model: wallModel('x', lengthX), x: vx(zone.minX) - thick, y: runOff, z: vz(zone.maxZ) },
    {
      model: wallModel('z', lengthZ),
      x: vx(zone.minX) - thick,
      y: runOff,
      z: vz(zone.minZ) - thick,
    },
    { model: wallModel('z', lengthZ), x: vx(zone.maxX), y: runOff, z: vz(zone.minZ) - thick },
  ];
}

/** Which way a stand's seats look. */
type Look = '+z' | '-z' | '+x' | '-x';

/**
 * A grandstand: tiers of seats stepping up from a low front wall with LED boards, the
 * crowd on them, a back wall with lit windows and a canopy over the back rows.
 */
function standModel(
  stand: { width: number; depth: number; height: number },
  look: Look,
  seed: number
): VoxelModel {
  const sx = Math.round(stand.width / voxelSize);
  const sz = Math.round(stand.depth / voxelSize);
  const H = Math.round(stand.height / voxelSize);
  const model = new VoxelModel(sx, H + 2, sz);
  const alongX = look === '+z' || look === '-z';
  const L = alongX ? sx : sz;
  const D = alongX ? sz : sx;
  // Local (l along the stand, d from the back (0) to the front (D − 1)).
  const put = (l: number, y: number, d: number, material: number) => {
    const [x, z] =
      look === '+z'
        ? [l, d]
        : look === '-z'
          ? [l, D - 1 - d]
          : look === '+x'
            ? [d, l]
            : [D - 1 - d, l];
    model.set(x, y, z, material);
  };
  const random = (a: number, b: number, c: number) => hash3(a, b, c, seed * 977 + 13);
  const back = 3;
  const frontWall = 2;
  const tierDepth = 4;
  const tiers = Math.floor((D - back - frontWall) / tierDepth);
  const rise = Math.max(1, Math.floor((H - 10) / tiers));
  const seats = [M.SeatRed, M.SeatBlue, M.SeatYellow];
  const crowd = [M.CrowdRed, M.CrowdBlue, M.CrowdYellow, M.CrowdGreen, M.CrowdWhite, M.CrowdViolet];
  const section = 24;
  const roofFrom = Math.round(D * 0.45);
  for (let l = 0; l < L; l++) {
    const aisle = l % section < 2 || l === L - 1;
    const color = seats[Math.floor(l / section + seed) % seats.length];
    // The back wall: dark panels, rows of small lit windows.
    for (let d = 0; d < back; d++)
      for (let y = 0; y < H; y++) {
        const outer = d === 0;
        const windowRow = y % 6 === 3 && l % 4 < 2 && y < H - 3;
        put(
          l,
          y,
          d,
          outer && windowRow
            ? random(l >> 2, y, 1) < 0.35
              ? M.GlassLit
              : M.Glass
            : y >= H - 2
              ? M.Parapet
              : M.PanelDark
        );
      }
    // The tiers, front (lowest) to back.
    for (let t = 0; t < tiers; t++) {
      const top = 3 + t * rise;
      for (let k = 0; k < tierDepth; k++) {
        const d = D - frontWall - 1 - t * tierDepth - k;
        if (d < back) continue;
        for (let y = 0; y < top; y++) put(l, y, d, M.ConcreteDark);
        const edge = k === 0;
        put(l, top, d, aisle || edge ? M.Concrete : color);
        if (!aisle && k === 2 && random(l, t, 3) < 0.65) {
          put(l, top + 1, d, crowd[Math.floor(random(t, l, 4) * crowd.length)]);
          put(l, top + 2, d, random(l, t, 5) < 0.75 ? M.Skin : M.SkinDark);
          // Now and then an arm up with a scarf.
          if (random(l, t, 6) < 0.08) put(l, top + 3, d, crowd[(l + t) % crowd.length]);
        }
      }
    }
    // The low front wall with an LED band.
    for (let d = D - frontWall; d < D; d++)
      for (let y = 0; y < 5; y++)
        put(
          l,
          y,
          d,
          y === 4
            ? M.Parapet
            : y === 2 && d === D - 1
              ? Math.floor(l / 32) % 2
                ? M.NeonAmber
                : M.NeonCyan
              : M.ConcreteDark
        );
    // The canopy over the back rows, its edge hazard-striped, downlights under it.
    for (let d = 0; d <= roofFrom; d++) {
      put(
        l,
        H,
        d,
        d === roofFrom
          ? Math.floor(l / 3) % 2
            ? M.Hazard
            : M.HazardBlack
          : l % 8 === 0
            ? M.SheetDark
            : M.Sheet
      );
    }
    if (l % 6 === 3) put(l, H - 1, roofFrom - 1, M.Lamp);
    // Thin posts holding the canopy's edge.
    if (l % (section * 2) === section) {
      for (let y = 0; y < H; y++) put(l, y, roofFrom, M.MetalDark);
    }
  }
  return model;
}

/** A floodlight mast: a thin lattice pole, a frame of lamps on top (lit on every side). */
function floodlightModel(facing: number): VoxelModel {
  const size = 15;
  const height = 60;
  const model = new VoxelModel(size, height + 4, size);
  const c = size >> 1;
  model.box(c - 2, 0, c - 2, c + 2, 1, c + 2, M.ConcreteDark);
  model.box(c, 2, c, c + 1, height - 10, c + 1, M.MetalDark);
  for (let y = 4; y < height - 10; y += 4) {
    model.set(c - 1, y, c, M.Metal);
    model.set(c + 2, y + 2, c + 1, M.Metal);
  }
  model.box(c, 2, c, c + 1, 4, c + 1, M.Hazard);
  // The lamp frame, tipped towards the track.
  for (let row = 0; row < 8; row++) {
    const y = height - 9 + row;
    const z = c + facing * (row >> 1) - facing * 2;
    for (let x = 1; x < size - 1; x++) {
      const frame = row === 0 || row === 7 || x === 1 || x === size - 2;
      model.set(x, y, z, frame ? M.MetalDark : (x + row) % 2 ? M.Floodlight : M.Lamp);
    }
  }
  model.set(c, height + 1, c, M.WarningLight);
  model.box(c, height - 10, c, c, height, c, M.MetalDark);
  return model;
}

/** How many rows of voxels an advertising board's face has (it leans back one voxel a row). */
const boardRows = 14;

/**
 * An advertising board on posts: a neon word on black, facing the camera (+z) and
 * leaning back 45° so the camera sees it almost square on.
 */
function boardModel(word: string, color: M): VoxelModel {
  const scale = 2;
  const width = textWidth(word, scale) + 10;
  const lift = 5;
  const depth = boardRows + 2;
  const front = depth - 1;
  const model = new VoxelModel(width, lift + boardRows + 1, depth);
  // The face drawn flat first, then laid on the slope.
  const face = new VoxelModel(width, boardRows, 1);
  face.box(0, 0, 0, width - 1, boardRows - 1, 0, (x, y) =>
    x === 0 || x === width - 1 || y === 0 || y === boardRows - 1 ? M.MetalDark : M.SignBlack
  );
  const lit = new VoxelModel(width, boardRows, 1);
  letters(lit, word, 5, 3, 0, 'z', color, scale);
  for (let x = 3; x < width - 3; x++) lit.set(x, 1, 0, color);
  for (let y = 0; y < boardRows; y++)
    for (let x = 0; x < width; x++) {
      model.set(x, lift + y, front - 1 - y, face.get(x, y, 0));
      const glow = lit.get(x, y, 0);
      if (glow) model.set(x, lift + y, front - y, glow);
    }
  for (const post of [1, width - 2]) {
    model.box(post, 0, front - 1, post, lift - 1, front - 1, M.MetalDark);
    model.box(
      post,
      0,
      front - boardRows,
      post,
      lift + boardRows - 2,
      front - boardRows,
      M.MetalDark
    );
  }
  return model;
}

/** The pits: a row of low boxes, roll-up doors half open on the lit bays, a neon sign. */
function pitModel(width: number, depth: number): VoxelModel {
  const W = Math.round(width / voxelSize);
  const D = Math.round(depth / voxelSize);
  const H = 10;
  const model = new VoxelModel(W, H + 8, D + 2);
  model.box(0, 0, 0, W - 1, H - 1, D - 1, (x, y) =>
    y === H - 1 ? M.Roof : y < 1 ? M.ConcreteDark : x % 16 === 0 ? M.ConcreteDark : M.Plaster
  );
  // Bays: open below, a half-rolled door above, lit inside.
  const bay = 16;
  for (let b = 0; b * bay < W; b++) {
    for (let x = b * bay + 2; x < (b + 1) * bay - 1 && x < W - 1; x++) {
      for (let y = 1; y < H - 2; y++) {
        model.set(x, y, D - 1, y < 5 ? 0 : y % 2 ? M.Door : M.DoorDark);
        if (y < 5) model.set(x, y, D - 2, 0);
        if (y < 5) model.set(x, y, D - 3, y < 3 ? M.Shopfront : M.GlassLit);
      }
      model.set(x, H - 2, D, (x >> 1) % 2 ? M.Hazard : M.HazardBlack);
    }
  }
  // The sign along the roof's front: «ПИТ-СТОП» in amber on black.
  const text = 'ПИТ-СТОП';
  const tw = textWidth(text, 1);
  const left = (W >> 1) - (tw >> 1);
  model.box(left - 2, H, D - 1, left + tw + 1, H + 6, D - 1, M.SignBlack);
  letters(model, text, left, H + 1, D, 'z', M.NeonAmber, 1);
  // Vents on the roof.
  for (let x = 6; x < W - 6; x += 22) model.box(x, H, 2, x + 4, H + 2, 6, M.Metal);
  return model;
}

/** A cluster of three oil drums, rusty, one knocked over. */
function drumsModel(): VoxelModel {
  const model = new VoxelModel(8, 5, 8);
  const drum = (cx: number, cz: number, color: M) => {
    for (let y = 0; y < 5; y++)
      for (let dz = -1; dz <= 1; dz++)
        for (let dx = -1; dx <= 1; dx++)
          model.set(cx + dx, y, cz + dz, y === 4 ? M.MetalDark : y === 2 ? M.Rust : color);
  };
  drum(2, 2, M.ContainerRed);
  drum(5, 2, M.ContainerBlue);
  // The one on its side.
  model.box(1, 0, 5, 6, 2, 7, (x, y, z) =>
    x === 1 || x === 6 ? M.MetalDark : (y + z) % 3 === 0 ? M.Rust : M.ContainerOrange
  );
  return model;
}

/** A loose pile of old tyres. */
function tyrePileModel(): VoxelModel {
  const model = new VoxelModel(6, 5, 6);
  const ring = (cx: number, y: number, cz: number) => {
    for (let dz = -2; dz <= 2; dz++)
      for (let dx = -2; dx <= 2; dx++) {
        const r = dx * dx + dz * dz;
        if (r > 5 || r < 1) continue;
        model.set(cx + dx, y, cz + dz, M.Tire);
      }
  };
  ring(2, 0, 2);
  ring(2, 1, 2);
  ring(3, 2, 3);
  ring(3, 3, 3);
  ring(3, 4, 2);
  return model;
}
