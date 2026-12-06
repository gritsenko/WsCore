import { mergeMeshes, meshModel, type MeshData, type Palette } from '../../voxel/Mesher';
import { hash3, VoxelModel, voxelSize } from '../../voxel/VoxelModel';
import { arena, type ArenaMap, type Obstacle } from '../Rules';
import { arenaPalette, M } from './Materials';

/** Half the drawn world in world units: the arena plus the cliffs around it. */
export const worldHalf = 64;
const cells = (worldHalf * 2) / voxelSize;
const tile = 32;
const chunk = 128;
/** The sand's surface, in voxels. */
export const sandLevel = 2;

const toVoxel = (world: number) => Math.floor((world + worldHalf) / voxelSize);
const toWorld = (voxel: number) => (voxel + 0.5) * voxelSize - worldHalf;

interface Placed {
  model: VoxelModel;
  x: number;
  y: number;
  z: number;
  shared?: MeshData;
}

export interface ArenaMeshes {
  chunks: MeshData[];
  /** Height of the ground surface at a world point (sand, plates, rock tops). */
  groundTop: (x: number, z: number) => number;
}

/** Column kinds of the ground. */
const enum Column {
  Sand = 0,
  Plate = 1,
  Rock = 2,
}

/** Builds the arena from Arena.json as voxels and meshes it in chunks. */
export function buildArena(map: ArenaMap = arena, palette: Palette = arenaPalette()): ArenaMeshes {
  const ground = new Ground(map);
  const placed: Placed[] = [];

  for (const [index, o] of map.obstacles.entries()) {
    if (o.kind !== 'mesa' && o.kind !== 'rocks')
      ground.flatten(o.x, o.z, Math.max(o.width, o.depth) / 2 + 0.25);
    if (o.kind === 'mesa') ground.mesa(o, index);
    else if (o.kind === 'rocks') ground.ridge(o, index);
    else if (o.kind === 'base') placed.push(baseModel(o, index));
    else if (o.kind === 'block') placed.push(blockModel(o, index));
    else if (o.kind === 'crate') placed.push(crateModel(o, index));
  }

  const shared = new Map<string, Placed>();
  const instance = (key: string, make: () => VoxelModel, x: number, y: number, z: number) => {
    let proto = shared.get(key);
    if (!proto) {
      const model = make();
      proto = {
        model,
        x: 0,
        y: 0,
        z: 0,
        shared: meshModel(model, { palette, voxelSize, skipBottom: true }),
      };
      shared.set(key, proto);
    }
    const { model } = proto;
    placed.push({ model, shared: proto.shared, x: x - (model.sx >> 1), y, z: z - (model.sz >> 1) });
  };

  for (const [index, d] of map.decor.entries()) {
    const x = toVoxel(d.x);
    const z = toVoxel(d.z);
    const y = ground.height[x + z * cells];
    if (d.kind === 'tree') {
      const variant = index % 4;
      instance(`tree${variant}`, () => treeModel(variant), x, y, z);
    } else if (d.kind === 'rubble') {
      placed.push({ ...rubbleModel(index), x: x - 6, y, z: z - 6 });
    } else if (d.kind === 'pad') {
      instance('pad', padModel, x, sandLevel, z);
      ground.flatten(d.x, d.z, 2);
    }
  }
  for (const kit of map.kits) {
    instance('kit', kitPadModel, toVoxel(kit.x), sandLevel, toVoxel(kit.z));
    ground.flatten(kit.x, kit.z, 1.4);
  }

  // Spatial index of everything placed, for face culling and contact shadows between models.
  const bucket = 32;
  const buckets = cells / bucket;
  const index: Placed[][] = Array.from({ length: buckets * buckets }, () => []);
  for (const item of placed) {
    const x0 = Math.max(0, Math.floor(item.x / bucket));
    const z0 = Math.max(0, Math.floor(item.z / bucket));
    const x1 = Math.min(buckets - 1, Math.floor((item.x + item.model.sx - 1) / bucket));
    const z1 = Math.min(buckets - 1, Math.floor((item.z + item.model.sz - 1) / bucket));
    for (let bz = z0; bz <= z1; bz++)
      for (let bx = x0; bx <= x1; bx++) index[bx + bz * buckets].push(item);
  }
  const solid = (x: number, y: number, z: number): boolean => {
    if (x < 0 || z < 0 || x >= cells || z >= cells || y < 0) return false;
    if (y < ground.height[x + z * cells]) return true;
    for (const item of index[Math.floor(x / bucket) + Math.floor(z / bucket) * buckets]) {
      if (item.model.get(x - item.x, y - item.y, z - item.z)) return true;
    }
    return false;
  };

  const chunks = cells / chunk;
  type Part = { mesh: MeshData; offset?: [number, number, number] };
  const parts: Part[][] = Array.from({ length: chunks * chunks }, () => []);
  const chunkOf = (x: number, z: number) =>
    Math.min(chunks - 1, Math.max(0, Math.floor(x / chunk))) +
    Math.min(chunks - 1, Math.max(0, Math.floor(z / chunk))) * chunks;
  const at = (x: number, y: number, z: number): [number, number, number] => [
    x * voxelSize - worldHalf,
    y * voxelSize,
    z * voxelSize - worldHalf,
  ];

  for (let tz = 0; tz < cells; tz += tile) {
    for (let tx = 0; tx < cells; tx += tile) {
      const model = ground.tile(tx, tz);
      parts[chunkOf(tx, tz)].push({
        mesh: meshModel(model, {
          palette,
          voxelSize,
          origin: [tx, 0, tz],
          outside: solid,
          skipBottom: true,
        }),
        offset: [-worldHalf, 0, -worldHalf],
      });
    }
  }
  for (const item of placed) {
    const mesh =
      item.shared ??
      meshModel(item.model, {
        palette,
        voxelSize,
        origin: [item.x, item.y, item.z],
        outside: solid,
        skipBottom: true,
      });
    parts[chunkOf(item.x + (item.model.sx >> 1), item.z + (item.model.sz >> 1))].push({
      mesh,
      offset: item.shared ? at(item.x, item.y, item.z) : [-worldHalf, 0, -worldHalf],
    });
  }

  return {
    chunks: parts.filter(list => list.length).map(list => mergeMeshes(list)),
    groundTop: (x, z) => {
      const vx = toVoxel(x);
      const vz = toVoxel(z);
      if (vx < 0 || vz < 0 || vx >= cells || vz >= cells) return sandLevel * voxelSize;
      return ground.height[vx + vz * cells] * voxelSize;
    },
  };
}

/** Value noise 0..1, smooth between grid points `size` world units apart. */
function smoothNoise(x: number, z: number, size: number, seed: number): number {
  const gx = Math.floor(x / size);
  const gz = Math.floor(z / size);
  const fx = x / size - gx;
  const fz = z / size - gz;
  const sx = fx * fx * (3 - 2 * fx);
  const sz = fz * fz * (3 - 2 * fz);
  const a = hash3(gx, seed, gz);
  const b = hash3(gx + 1, seed, gz);
  const c = hash3(gx, seed, gz + 1);
  const d = hash3(gx + 1, seed, gz + 1);
  return a + (b - a) * sx + (c - a) * sz + (a - b - c + d) * sx * sz;
}

/** Rock layers: bands a few voxels thick that wander a little. */
function strata(x: number, y: number, z: number, seed: number): M {
  const wobble = smoothNoise(x, z, 9, seed) * 3;
  const band = Math.floor((y + wobble) / 3) % 4;
  const fleck = hash3(x, y, z, seed + 11);
  if (fleck < 0.02) return M.RockDark;
  return [M.RockA, M.RockB, M.RockC, M.RockB][band];
}

/** The ground as columns: how high each one is, what its top is and what kind it is. */
class Ground {
  readonly height = new Uint8Array(cells * cells);
  readonly top = new Uint8Array(cells * cells);
  readonly kind = new Uint8Array(cells * cells);
  private readonly pebble = new Uint8Array(cells * cells);

  constructor(private readonly map: ArenaMap) {
    const { limit } = map;
    for (let vz = 0; vz < cells; vz++) {
      for (let vx = 0; vx < cells; vx++) {
        const x = toWorld(vx);
        const z = toWorld(vz);
        const i = vx + vz * cells;
        const outside = Math.max(Math.abs(x), Math.abs(z)) - limit - 0.5;
        if (outside > 0) {
          // The canyon's walls: steep, layered, a ragged but smooth rim.
          const rim = smoothNoise(x, z, 6, 5) * 9 + smoothNoise(x, z, 2.5, 6) * 3;
          const h = 12 + Math.min(outside, 3) * 6 + outside * 2 + rim;
          this.height[i] = Math.min(46, Math.floor(h));
          this.kind[i] = Column.Rock;
          this.top[i] = smoothNoise(x, z, 3, 8) < 0.35 ? M.RockTopDark : M.RockTop;
          continue;
        }
        this.height[i] = sandLevel;
        // Hard plates of dried sand, one voxel up, between softer sand.
        const plate = plateAt(x, z);
        const tone = hash3(Math.floor(vx / 14), 2, Math.floor(vz / 14));
        const speck = hash3(vx, 0, vz);
        if (plate === 2) {
          this.height[i] = sandLevel + 1;
          this.kind[i] = Column.Plate;
          this.top[i] = speck < 0.07 ? M.SandPlateEdge : M.SandPlate;
        } else if (plate === 1) {
          this.top[i] = M.Crack;
        } else {
          this.top[i] =
            speck < 0.05
              ? M.SandDark
              : tone > 0.72
                ? M.SandLight
                : tone < 0.22
                  ? M.SandDark
                  : M.Sand;
          if (speck > 0.9975) this.pebble[i] = 1;
        }
      }
    }
  }

  /** A flat table of layered rock that fills the obstacle's box, its edges worn a little inwards. */
  mesa(o: Obstacle, seed: number): void {
    const top = sandLevel + Math.round(o.height / voxelSize);
    this.columns(o, (x, z, edge, vx, vz, i) => {
      const worn = hash3(Math.floor(vx / 2), seed, Math.floor(vz / 2)) * 0.7;
      if (edge < worn) return;
      const notch = hash3(Math.floor(vx / 3), seed + 1, Math.floor(vz / 3)) < 0.18 ? 1 : 0;
      this.height[i] = top - (edge < 1.2 ? notch : 0);
      this.kind[i] = Column.Rock;
      this.top[i] =
        hash3(Math.floor(vx / 5), seed + 2, Math.floor(vz / 5)) < 0.3 ? M.RockTopDark : M.RockTop;
      this.pebble[i] = 0;
    });
  }

  /** A row of rounded boulders inside the obstacle's box. */
  ridge(o: Obstacle, seed: number): void {
    const along = o.width >= o.depth ? 'x' : 'z';
    const length = along === 'x' ? o.width : o.depth;
    const radius = (along === 'x' ? o.depth : o.width) / 2;
    const count = Math.max(1, Math.round(length / (radius * 1.6)));
    const peak = o.height / voxelSize;
    this.columns(o, (x, z, _edge, vx, vz, i) => {
      let best = 0;
      for (let b = 0; b < count; b++) {
        const t = (b + 0.5) / count - 0.5;
        const cx = along === 'x' ? o.x + t * length : o.x;
        const cz = along === 'z' ? o.z + t * length : o.z;
        const r = radius * (0.85 + hash3(b, seed, 3) * 0.3);
        const d = Math.hypot(x - cx, z - cz) / r;
        if (d < 1) best = Math.max(best, Math.sqrt(1 - d * d) * (0.75 + hash3(b, seed, 4) * 0.25));
      }
      if (best <= 0.12) return;
      const h =
        sandLevel + Math.max(1, Math.round(best * peak + smoothNoise(x, z, 1.5, seed) * 1.2));
      this.height[i] = h;
      this.kind[i] = Column.Rock;
      this.top[i] = smoothNoise(x, z, 1.2, seed + 5) < 0.4 ? M.RockA : M.RockC;
      this.pebble[i] = 0;
    });
  }

  /** Plain sand under a pad. */
  flatten(x: number, z: number, radius: number): void {
    for (let vz = toVoxel(z - radius); vz <= toVoxel(z + radius); vz++) {
      for (let vx = toVoxel(x - radius); vx <= toVoxel(x + radius); vx++) {
        const i = vx + vz * cells;
        if (this.kind[i] === Column.Rock) continue;
        this.height[i] = sandLevel;
        this.kind[i] = Column.Sand;
        this.top[i] = M.Sand;
        this.pebble[i] = 0;
      }
    }
  }

  private columns(
    o: Obstacle,
    apply: (x: number, z: number, edge: number, vx: number, vz: number, i: number) => void
  ): void {
    const minX = o.x - o.width / 2;
    const maxX = o.x + o.width / 2;
    const minZ = o.z - o.depth / 2;
    const maxZ = o.z + o.depth / 2;
    for (let vz = toVoxel(minZ); vz < toVoxel(maxZ); vz++) {
      for (let vx = toVoxel(minX); vx < toVoxel(maxX); vx++) {
        const x = toWorld(vx);
        const z = toWorld(vz);
        const edge = Math.min(x - minX, maxX - x, z - minZ, maxZ - z);
        apply(x, z, edge, vx, vz, vx + vz * cells);
      }
    }
  }

  tile(tx: number, tz: number): VoxelModel {
    let sy = 1;
    for (let z = 0; z < tile; z++)
      for (let x = 0; x < tile; x++) sy = Math.max(sy, this.height[tx + x + (tz + z) * cells] + 1);
    const model = new VoxelModel(tile, sy, tile);
    for (let z = 0; z < tile; z++) {
      for (let x = 0; x < tile; x++) {
        const vx = tx + x;
        const vz = tz + z;
        const i = vx + vz * cells;
        const h = this.height[i];
        const top = this.top[i];
        const rock = this.kind[i] === Column.Rock;
        for (let y = 0; y < h; y++) {
          const material =
            y === h - 1
              ? top
              : rock && y >= sandLevel - 1
                ? strata(vx, y, vz, 3)
                : y === h - 2 && this.kind[i] === Column.Plate
                  ? M.SandPlateEdge
                  : M.SandDark;
          model.set(x, y, z, material);
        }
        if (this.pebble[i]) model.set(x, h, z, M.Pebble);
      }
    }
    return model;
  }
}

/**
 * Dried plates: cells of a jittered grid, some of them raised. 2 = on a plate, 1 = in the crack
 * around one, 0 = plain sand.
 */
function plateAt(x: number, z: number): number {
  const size = 7;
  const cx = Math.floor(x / size);
  const cz = Math.floor(z / size);
  let first = Infinity;
  let second = Infinity;
  let owner = 0;
  for (let dz = -1; dz <= 1; dz++) {
    for (let dx = -1; dx <= 1; dx++) {
      const gx = cx + dx;
      const gz = cz + dz;
      const px = (gx + 0.2 + hash3(gx, 21, gz) * 0.6) * size;
      const pz = (gz + 0.2 + hash3(gx, 22, gz) * 0.6) * size;
      const d = Math.hypot(x - px, z - pz);
      if (d < first) {
        second = first;
        first = d;
        owner = gx * 7919 + gz;
      } else if (d < second) {
        second = d;
      }
    }
  }
  const raised = hash3(owner, 23, 0) < 0.32;
  if (!raised) return 0;
  const gap = second - first;
  if (gap < 0.35) return 1;
  return 2;
}

// ---- models -------------------------------------------------------------------------------

/** A model the size of an obstacle's box (in voxels), placed on the sand. */
function boxed(
  o: Obstacle,
  extraHeight = 0
): { model: VoxelModel; W: number; H: number; D: number } {
  const W = Math.round(o.width / voxelSize);
  const D = Math.round(o.depth / voxelSize);
  const H = Math.round(o.height / voxelSize);
  return { model: new VoxelModel(W, H + extraHeight, D), W, H, D };
}

const place = (o: Obstacle, model: VoxelModel): Placed => ({
  model,
  x: toVoxel(o.x - o.width / 2),
  y: sandLevel,
  z: toVoxel(o.z - o.depth / 2),
});

/** A low building of the outpost: panelled walls, a blue band, windows, roof gear. */
function baseModel(o: Obstacle, seed: number): Placed {
  const { model, W, H, D } = boxed(o, 9);
  model.box(0, 0, 0, W - 1, H - 1, D - 1, (x, y, z) => {
    const face = x === 0 || z === 0 || x === W - 1 || z === D - 1;
    if (!face) return M.Concrete;
    if (y === 0) return M.ConcreteDark;
    if (y === H - 3) return M.Trim;
    const run = x === 0 || x === W - 1 ? z : x;
    if (y >= 4 && y <= 6 && run % 6 >= 2 && run % 6 <= 3 && run > 1 && run < Math.max(W, D) - 2)
      return hash3(run, seed, y) < 0.15 ? M.WindowLit : M.Window;
    if (run % 6 === 0) return M.PanelDark;
    return y < 3 ? M.PanelDark : M.Panel;
  });
  // Parapet and roof.
  model.box(0, H - 1, 0, W - 1, H - 1, D - 1, M.Roof);
  for (let x = 0; x < W; x++) {
    model.set(x, H, 0, M.ConcreteLight);
    model.set(x, H, D - 1, M.ConcreteLight);
  }
  for (let z = 0; z < D; z++) {
    model.set(0, H, z, M.ConcreteLight);
    model.set(W - 1, H, z, M.ConcreteLight);
  }
  // A vent box and an antenna mast with a dish and a red beacon.
  const vx = Math.floor(W * 0.3);
  const vz = Math.floor(D * 0.5);
  model.box(vx - 1, H, vz - 1, vx + 1, H + 1, vz + 1, M.Metal);
  model.box(vx - 1, H + 2, vz - 1, vx + 1, H + 2, vz + 1, M.MetalDark);
  const ax = Math.floor(W * 0.72);
  const az = Math.floor(D * 0.5);
  model.box(ax, H, az, ax, H + 7, az, M.MetalDark);
  model.box(ax - 1, H + 5, az - 1, ax + 1, H + 5, az + 1, M.Antenna);
  model.set(ax, H + 8, az, M.Beacon);
  // A door with hazard stripes on the longer side.
  const long = W >= D;
  const mid = Math.floor((long ? W : D) / 2);
  for (let k = -1; k <= 1; k++) {
    for (let y = 1; y <= 4; y++) {
      if (long) model.set(mid + k, y, D - 1, M.MetalDark);
      else model.set(W - 1, y, mid + k, M.MetalDark);
    }
    if (long) model.set(mid + k, 5, D - 1, (mid + k) & 1 ? M.Hazard : M.HazardDark);
    else model.set(W - 1, 5, mid + k, (mid + k) & 1 ? M.Hazard : M.HazardDark);
  }
  return place(o, model);
}

/** A concrete barrier block: chipped corners, a hazard band. */
function blockModel(o: Obstacle, seed: number): Placed {
  const { model, W, H, D } = boxed(o);
  model.box(0, 0, 0, W - 1, H - 1, D - 1, (x, y, z) => {
    const corner = (x === 0 || x === W - 1) && (z === 0 || z === D - 1);
    if (corner && (y === H - 1 || hash3(x, y + seed, z) < 0.3)) return 0;
    if (y === 2 || y === 3) return (x + z + y) % 4 < 2 ? M.Hazard : M.HazardDark;
    return hash3(x, y, z + seed) < 0.12 ? M.ConcreteDark : M.Concrete;
  });
  return place(o, model);
}

/** A supply crate: wooden or metal, every other one. */
function crateModel(o: Obstacle, seed: number): Placed {
  const { model, W, H, D } = boxed(o);
  const wood = seed % 2 === 0;
  model.box(0, 0, 0, W - 1, H - 1, D - 1, (x, y, z) => {
    const edges =
      Number(x === 0 || x === W - 1) +
      Number(y === 0 || y === H - 1) +
      Number(z === 0 || z === D - 1);
    if (edges >= 2) return wood ? M.CrateWoodDark : M.MetalDark;
    return wood ? (y % 2 ? M.CrateWood : M.CrateWoodDark) : M.CrateMetal;
  });
  return place(o, model);
}

/** Dry trees: two leafless, two with autumn crowns. */
function treeModel(variant: number): VoxelModel {
  const model = new VoxelModel(13, 18, 13);
  const c = 6;
  const height = 8 + variant;
  model.box(c, 0, c, c, height, c, M.Trunk);
  model.set(c + 1, 0, c, M.TrunkDark);
  model.set(c, 0, c + 1, M.TrunkDark);
  if (variant < 2) {
    // Bare branches.
    const branches = [
      [1, 0],
      [-1, 0],
      [0, 1],
      [0, -1],
    ];
    for (const [k, [dx, dz]] of branches.entries()) {
      const from = 4 + k + variant;
      for (let s = 1; s <= 3; s++) model.set(c + dx * s, from + s, c + dz * s, M.TrunkDark);
    }
    return model;
  }
  const leaves = variant === 2 ? [M.LeafOrange, M.LeafYellow] : [M.LeafRed, M.LeafOrange];
  const cy = height + 2;
  const r = 4.2;
  for (let y = cy - 4; y <= cy + 4; y++)
    for (let z = 0; z < 13; z++)
      for (let x = 0; x < 13; x++) {
        const d = Math.hypot(x - c, (y - cy) * 1.25, z - c);
        if (d < r - hash3(x, y, z, variant) * 1.2)
          model.set(x, y, z, hash3(x, y, z, 31) < 0.35 ? leaves[1] : leaves[0]);
      }
  return model;
}

/** Bits of concrete and metal lying about. */
function rubbleModel(seed: number): { model: VoxelModel } {
  const model = new VoxelModel(12, 3, 12);
  for (let n = 0; n < 9; n++) {
    const x = Math.floor(hash3(n, seed, 1) * 10);
    const z = Math.floor(hash3(n, seed, 2) * 10);
    const big = hash3(n, seed, 3) < 0.4;
    const material = hash3(n, seed, 4) < 0.3 ? M.Rust : M.ConcreteDark;
    model.box(x, 0, z, x + (big ? 1 : 0), big ? 1 : 0, z + 1, material);
  }
  return { model };
}

/** A spawn pad: a dark ring with lights. */
function padModel(): VoxelModel {
  const size = 15;
  const model = new VoxelModel(size, 1, size);
  const c = (size - 1) / 2;
  for (let z = 0; z < size; z++)
    for (let x = 0; x < size; x++) {
      const d = Math.hypot(x - c, z - c);
      if (d > 7.2 || d < 5.4) continue;
      const lit = (Math.round(Math.atan2(z - c, x - c) * 4) & 3) === 0 && d > 6;
      model.set(x, 0, z, lit ? M.PadLight : M.PadRing);
    }
  return model;
}

/** The base under a repair kit (the kit itself is drawn by the page and comes and goes). */
function kitPadModel(): VoxelModel {
  const size = 9;
  const model = new VoxelModel(size, 1, size);
  const c = (size - 1) / 2;
  for (let z = 0; z < size; z++)
    for (let x = 0; x < size; x++) {
      const d = Math.hypot(x - c, z - c);
      if (d <= 4.4) model.set(x, 0, z, d > 3.4 ? M.Hazard : M.KitBase);
    }
  return model;
}
