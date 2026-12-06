import district from '../../../../WsServer/WsServer/Games/City/District.json';
import { mergeMeshes, meshModel, type MeshData, type Palette } from '../voxel/Mesher';
import { hash3, VoxelModel } from '../voxel/VoxelModel';
import { cityPalette, M } from './Materials';

/** World size of one voxel; cars, buildings and the ground share it. */
export const voxelSize = 0.25;
/** Half the drawn world in world units: the district plus woods around it. */
export const worldHalf = 96;
const cells = (worldHalf * 2) / voxelSize;
const tile = 32;
const chunk = 128;

export interface Building {
  x: number;
  z: number;
  width: number;
  depth: number;
  height: number;
  kind: string;
}
export interface Prop {
  kind: string;
  x: number;
  z: number;
  width: number;
  depth: number;
}

export const cityMap = district as {
  limit: number;
  roadCenters: number[];
  roadWidth: number;
  buildings: Building[];
  props: Prop[];
};

const toVoxel = (world: number) => Math.floor((world + worldHalf) / voxelSize);
const toWorld = (voxel: number) => (voxel + 0.5) * voxelSize - worldHalf;

interface Placed {
  model: VoxelModel;
  x: number;
  y: number;
  z: number;
  /** A shared model meshed once and moved into place (trees, lamps, containers). */
  shared?: MeshData;
  /** Big enough to hide a car: the car's silhouette shows through it (buildings). */
  occluder?: boolean;
}

export interface CityMeshes {
  chunks: MeshData[];
  /** Buildings, apart from the rest: only these show a hidden car's silhouette. */
  occluders: MeshData[];
  /** Height of the ground surface (road, sidewalk, grass) at a world point. */
  groundTop: (x: number, z: number) => number;
}

/** Builds the whole district from District.json as voxels and meshes it in chunks. */
export function buildCity(palette: Palette = cityPalette()): CityMeshes {
  const ground = new Ground();
  const placed: Placed[] = [];
  const { limit, buildings, props } = cityMap;

  for (const [index, building] of buildings.entries()) {
    placed.push(buildingModel(building, index));
    ground.footprint(building.x, building.z, building.width, building.depth, 2.2, M.Concrete);
    ground.lower(building.x, building.z, building.width, building.depth);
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

  for (const [index, prop] of props.entries()) {
    const x = toVoxel(prop.x);
    const z = toVoxel(prop.z);
    if (prop.kind === 'tree') {
      instance(`tree${index % 4}`, () => treeModel(index % 4), x, 2, z);
      ground.pit(x, z);
    } else if (prop.kind === 'lamp') {
      instance(`lamp${lampFacing(prop)}`, () => lampModel(lampFacing(prop)), x, 2, z);
    } else if (prop.kind === 'container') {
      const along = prop.width >= prop.depth ? 'x' : 'z';
      const color = [M.ContainerRed, M.ContainerBlue, M.ContainerGreen, M.ContainerOrange][
        index % 4
      ];
      instance(`container${along}${color}`, () => containerModel(along, color), x, 2, z);
      if (index % 3 === 0) {
        const top = [M.ContainerBlue, M.ContainerOrange, M.ContainerRed][index % 3];
        instance(`container${along}${top}`, () => containerModel(along, top), x, 12, z);
      }
      ground.footprint(prop.x, prop.z, prop.width, prop.depth, 1.2, M.Concrete);
    }
  }

  // Woods outside the barrier: never reached by cars, so not in the server's map.
  for (let gz = -worldHalf + 3; gz < worldHalf - 2; gz += 5.5) {
    for (let gx = -worldHalf + 3; gx < worldHalf - 2; gx += 5.5) {
      const h = hash3(Math.round(gx), 7, Math.round(gz));
      const x = gx + (hash3(Math.round(gx), 1, Math.round(gz)) - 0.5) * 3.5;
      const z = gz + (hash3(Math.round(gx), 2, Math.round(gz)) - 0.5) * 3.5;
      if (Math.max(Math.abs(x), Math.abs(z)) < limit + 3.5 || h < 0.3) continue;
      instance(
        `tree${Math.floor(h * 4) % 4}`,
        () => treeModel(Math.floor(h * 4) % 4),
        toVoxel(x),
        2,
        toVoxel(z)
      );
    }
  }

  placed.push(...barrier(limit));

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
  const occluderParts: Part[][] = Array.from({ length: chunks * chunks }, () => []);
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
    const into = item.occluder ? occluderParts : parts;
    into[chunkOf(item.x + (item.model.sx >> 1), item.z + (item.model.sz >> 1))].push({
      mesh,
      offset: item.shared ? at(item.x, item.y, item.z) : [-worldHalf, 0, -worldHalf],
    });
  }

  return {
    chunks: parts.filter(list => list.length).map(list => mergeMeshes(list)),
    occluders: occluderParts.filter(list => list.length).map(list => mergeMeshes(list)),
    groundTop: (x, z) => {
      const vx = toVoxel(x);
      const vz = toVoxel(z);
      if (vx < 0 || vz < 0 || vx >= cells || vz >= cells) return 0;
      return ground.height[vx + vz * cells] * voxelSize;
    },
  };
}

/** The ground as columns: how high each one is and what its top is made of. */
class Ground {
  readonly height = new Uint8Array(cells * cells);
  readonly top = new Uint8Array(cells * cells);
  private readonly tuft = new Uint8Array(cells * cells);

  constructor() {
    const { limit, roadCenters, roadWidth } = cityMap;
    const half = roadWidth / 2;
    const walk = half + 2.5;
    for (let vz = 0; vz < cells; vz++) {
      for (let vx = 0; vx < cells; vx++) {
        const x = toWorld(vx);
        const z = toWorld(vz);
        const i = vx + vz * cells;
        const inside = Math.abs(x) < limit && Math.abs(z) < limit;
        const nearX = nearest(roadCenters, x);
        const nearZ = nearest(roadCenters, z);
        const acrossX = Math.abs(x - nearX);
        const acrossZ = Math.abs(z - nearZ);
        if (inside && (acrossX < half || acrossZ < half)) {
          this.height[i] = 1;
          this.top[i] = roadMark(x, z, nearX, nearZ, half, walk);
          continue;
        }
        if (inside && (acrossX < walk || acrossZ < walk)) {
          this.height[i] = 2;
          const curb = Math.min(acrossX, acrossZ) < half + voxelSize;
          this.top[i] = curb
            ? M.Curb
            : (Math.floor(x) + Math.floor(z)) & 1
              ? M.Paving
              : M.PavingDark;
          continue;
        }
        this.height[i] = 2;
        const h = hash3(vx, 0, vz);
        const patch = hash3(Math.floor(vx / 6), 3, Math.floor(vz / 6));
        this.top[i] = patch > 0.85 ? M.GrassDark : M.Grass;
        if (h < 0.018) this.tuft[i] = h < 0.002 ? M.Flower : M.GrassTuft;
      }
    }
  }

  /** Paves the ground under and around a box (buildings sit one layer lower). */
  footprint(x: number, z: number, width: number, depth: number, apron: number, top: M): void {
    const box = (pad: number, apply: (i: number) => void) => {
      for (let vz = toVoxel(z - depth / 2 - pad); vz < toVoxel(z + depth / 2 + pad); vz++) {
        for (let vx = toVoxel(x - width / 2 - pad); vx < toVoxel(x + width / 2 + pad); vx++) {
          if (vx >= 0 && vz >= 0 && vx < cells && vz < cells) apply(vx + vz * cells);
        }
      }
    };
    box(apron, i => {
      if (this.top[i] === M.Grass || this.top[i] === M.GrassDark) {
        this.top[i] = hash3(i, 9, 0) < 0.12 ? M.ConcreteDark : top;
        this.tuft[i] = 0;
      }
    });
  }

  /** A square of soil around a tree trunk. */
  pit(vx: number, vz: number): void {
    for (let z = vz - 2; z <= vz + 1; z++) {
      for (let x = vx - 2; x <= vx + 1; x++) {
        const i = x + z * cells;
        if (this.height[i] === 2 && this.top[i] !== M.Curb) {
          this.top[i] = M.Dirt;
          this.tuft[i] = 0;
        }
      }
    }
  }

  tile(tx: number, tz: number): VoxelModel {
    const model = new VoxelModel(tile, 3, tile);
    for (let z = 0; z < tile; z++) {
      for (let x = 0; x < tile; x++) {
        const i = tx + x + (tz + z) * cells;
        const h = this.height[i];
        const top = this.top[i];
        const base =
          top === M.Grass || top === M.GrassDark || top === M.Dirt
            ? M.Dirt
            : top === M.Curb || top === M.Paving || top === M.PavingDark
              ? M.Curb
              : top;
        for (let y = 0; y < h; y++) model.set(x, y, z, y === h - 1 ? top : base);
        if (this.tuft[i]) model.set(x, h, z, this.tuft[i]);
      }
    }
    return model;
  }

  /** Building footprints are one layer lower: the building stands on the base layer. */
  lower(x: number, z: number, width: number, depth: number): void {
    for (let vz = toVoxel(z - depth / 2); vz < toVoxel(z + depth / 2); vz++) {
      for (let vx = toVoxel(x - width / 2); vx < toVoxel(x + width / 2); vx++) {
        this.height[vx + vz * cells] = 1;
      }
    }
  }
}

function nearest(values: readonly number[], at: number): number {
  let best = values[0];
  for (const value of values) if (Math.abs(value - at) < Math.abs(best - at)) best = value;
  return best;
}

/** The road surface: lane lines, crossings, the taxi rank, patched asphalt. */
function roadMark(
  x: number,
  z: number,
  nearX: number,
  nearZ: number,
  half: number,
  walk: number
): M {
  const onX = Math.abs(x - nearX) < half;
  const onZ = Math.abs(z - nearZ) < half;
  const patch =
    hash3(Math.floor(x / 2.5), 5, Math.floor(z / 2.5)) < 0.07 ? M.AsphaltPatch : M.Asphalt;
  if (onX && onZ) return patch;
  // Along the road: `along` runs with traffic, `across` from the centre line.
  const across = onX ? x - nearX : z - nearZ;
  const along = onX ? z : x;
  const crossing = nearest(cityMap.roadCenters, along);
  const fromCrossing = Math.abs(along - crossing);

  // The garage pad: a marked box with «ГАРАЖ» on the asphalt, in place of the rank's bays.
  const pad = garageMark(x, z);
  if (pad !== null) return pad ? M.LineGarage : patch;
  // The taxi rank in front of the depot: a yellow box with a bay per car.
  if (!onX && Math.abs(z - 47.5) < 5.6 && x > -42 && x < -1.4) {
    const edge = Math.abs(z - 47.5) > 5.3 || x < -41.7 || x > -1.7;
    const bay = Math.abs(((x + 41.5) % 5) + 5) % 5 < 0.25 && Math.abs(z - 47.5) > 1;
    return edge ? M.LineYellow : bay ? M.LineWhite : patch;
  }
  if (fromCrossing >= half + 0.5 && fromCrossing < walk - 0.25) {
    return Math.abs(across) < half - 1 && Math.floor(across * 2) % 2 === 0 ? M.LineWhite : patch;
  }
  if (fromCrossing < walk) return patch;
  const a = Math.abs(across);
  if (a < 0.25 && ((along % 4) + 4) % 4 < 2) return M.LineYellow;
  if (a >= half - 0.75 && a < half - 0.5) return M.LineWhite;
  return patch;
}

/**
 * Where the car stands to use the garage (the server's zone; part of it is the sidewalk).
 * Only painted — nothing here changes collisions.
 */
export const garageZone = { minX: -25, maxX: -7, minZ: 41, maxZ: 47 } as const;

const garageText = 'ГАРАЖ';
const garageGlyph = 0.5;

/** The garage pad's paint at a road point: true = marking, false = bare, null = not the pad. */
function garageMark(x: number, z: number): boolean | null {
  const { minX, maxX, maxZ } = garageZone;
  const minZ = 42; // the road's edge: the zone's first metre is the sidewalk
  if (x < minX || x >= maxX || z < minZ || z >= maxZ) return null;
  const edge = 0.25;
  if (x < minX + edge || x >= maxX - edge || z >= maxZ - edge) return true;
  // The letters read from the camera's side: along +x, their tops towards -z.
  const columns = [...garageText].reduce((sum, letter) => sum + glyphs[letter][0].length + 1, -1);
  const left = (minX + maxX) / 2 - (columns * garageGlyph) / 2;
  const top = (minZ + maxZ) / 2 - (5 * garageGlyph) / 2;
  const row = Math.floor((z - top) / garageGlyph);
  let column = Math.floor((x - left) / garageGlyph);
  if (row < 0 || row >= 5 || column < 0) return false;
  for (const letter of garageText) {
    const glyph = glyphs[letter];
    if (column < glyph[0].length) return glyph[row][column] === '1';
    column -= glyph[0].length + 1;
    if (column < 0) return false;
  }
  return false;
}

function lampFacing(prop: Prop): number {
  const { roadCenters, roadWidth } = cityMap;
  const half = roadWidth / 2;
  const nx = nearest(roadCenters, prop.x);
  const nz = nearest(roadCenters, prop.z);
  // The lamp's arm reaches over the road it stands beside.
  if (Math.abs(Math.abs(prop.x - nx) - (half + 1.3)) < 0.01) return prop.x > nx ? 2 : 0;
  return prop.z > nz ? 3 : 1;
}

// ---- models -------------------------------------------------------------------------------

function buildingModel(building: Building, index: number): Placed {
  const W = Math.round(building.width / voxelSize);
  const D = Math.round(building.depth / voxelSize);
  const H = Math.round(building.height / voxelSize);
  const model = new VoxelModel(W, H + 40, D);
  const x = toVoxel(building.x - building.width / 2);
  const z = toVoxel(building.z - building.depth / 2);
  const random = (a: number, b: number, c: number) => hash3(a, b, c, index * 31 + 7);

  if (building.kind === 'tower') {
    model.box(0, 0, 0, W - 1, H - 1, D - 1, (_, y) =>
      y < 6 ? M.PanelDark : y % 12 === 0 ? M.PanelDark : M.Panel
    );
    facades(model, (a, y, length) => {
      const row = y % 12;
      if (y < 12 || row < 3 || row > 9) return 0;
      if (a < 3 || a > length - 4) return 0;
      return a % 9 === 0
        ? M.Frame
        : random(Math.floor(a / 9), y >> 3, length) < 0.06
          ? M.GlassLit
          : M.Glass;
    });
    entrance(model, W, D, M.Glass);
  } else if (building.kind === 'garage') {
    model.box(0, 0, 0, W - 1, H - 1, D - 1, (_, y) =>
      y < 4 ? M.PlasterDark : y > H - 3 ? M.PlasterDark : M.Plaster
    );
    facades(model, (a, y, length, side) => {
      if (side === 3) return 0; // the doors' side
      return y >= 10 && y < 16 && a > 3 && a < length - 4 && a % 10 < 5 ? M.Glass : 0;
    });
    // Three roll-up doors facing the taxi rank (+z).
    for (const center of [-5, 0, 5]) {
      const cx = Math.round(W / 2 + center / voxelSize);
      for (let y = 0; y < 13; y++) {
        for (let dx = -7; dx <= 7; dx++) {
          model.set(cx + dx, y, D - 1, 0);
          model.set(cx + dx, y, D - 2, 0);
          model.set(cx + dx, y, D - 3, y % 2 ? M.Door : M.DoorDark);
        }
      }
      for (let dx = -4; dx <= 4; dx++) model.set(cx + dx, 14, D - 1, M.Lamp);
    }
    taxiSign(model, W, H, D);
  } else {
    // Works: brick, with tall factory windows.
    model.box(0, 0, 0, W - 1, H - 1, D - 1, (bx, y, bz) =>
      y < 5 ? M.ConcreteDark : random(bx, y, bz) < 0.1 ? M.BrickDark : M.BrickRed
    );
    facades(model, (a, y, length) => {
      if (y < 7 || y > H - 6) return 0;
      const column = a % 14;
      if (a < 4 || a > length - 5 || column < 4 || column > 10) return 0;
      const row = (y - 7) % 18;
      if (row > 12) return 0;
      return column === 7 || row === 6 ? M.Frame : M.Glass;
    });
    entrance(model, W, D, M.Door);
  }

  // Roof: a parapet ring and machinery.
  for (let bz = 0; bz < D; bz++) {
    for (let bx = 0; bx < W; bx++) {
      const edge = bx === 0 || bz === 0 || bx === W - 1 || bz === D - 1;
      model.set(bx, H - 1, bz, edge ? M.Parapet : M.Roof);
      if (edge) {
        model.set(bx, H, bz, M.Parapet);
        model.set(bx, H + 1, bz, M.Parapet);
      }
    }
  }
  const units = building.kind === 'garage' ? 2 : 3 + (index % 3);
  for (let u = 0; u < units; u++) {
    const ux = 4 + Math.floor(random(u, 1, 2) * (W - 16));
    const uz = 4 + Math.floor(random(u, 3, 4) * (D - 14));
    model.box(ux, H, uz, ux + 7, H + 4, uz + 5, M.Metal);
    model.box(ux + 2, H + 5, uz + 1, ux + 5, H + 5, uz + 4, M.MetalDark);
  }
  if (building.kind === 'tower') waterTank(model, W - 12, H, 10);
  if (building.kind === 'works' && index === 0) chimney(model, 8, H, 8);
  return { model, x, y: 1, z, occluder: true };
}

/**
 * Cuts windows into all four walls: `pattern` returns the material set one voxel in (the
 * outer voxel is removed, so every window is a real recess with its own shadow).
 * Sides: 0 = -x, 1 = +x, 2 = -z, 3 = +z; `a` runs along the wall.
 */
function facades(
  model: VoxelModel,
  pattern: (a: number, y: number, length: number, side: number) => number
): void {
  const { sx: W, sz: D } = model;
  for (let y = 0; y < model.sy; y++) {
    for (let side = 0; side < 4; side++) {
      const length = side < 2 ? D : W;
      for (let a = 0; a < length; a++) {
        const [ox, oz, ix, iz] =
          side === 0
            ? [0, a, 1, a]
            : side === 1
              ? [W - 1, a, W - 2, a]
              : side === 2
                ? [a, 0, a, 1]
                : [a, D - 1, a, D - 2];
        if (!model.get(ox, y, oz)) continue;
        const inner = pattern(a, y, length, side);
        if (!inner) continue;
        model.set(ox, y, oz, 0);
        model.set(ix, y, iz, inner);
        // A light sill under every window.
        if (!pattern(a, y - 1, length, side) && model.get(ox, y - 1, oz))
          model.set(ox, y - 1, oz, M.Frame);
      }
    }
  }
}

function entrance(model: VoxelModel, W: number, D: number, door: M): void {
  const cx = W >> 1;
  for (let y = 0; y < 10; y++) {
    for (let dx = -4; dx <= 4; dx++) {
      model.set(cx + dx, y, D - 1, 0);
      model.set(cx + dx, y, D - 2, Math.abs(dx) === 4 || y === 9 ? M.Frame : door);
    }
  }
  model.box(cx - 6, 10, D - 1, cx + 6, 10, D - 1, M.MetalDark);
}

function waterTank(model: VoxelModel, cx: number, base: number, cz: number): void {
  for (const [lx, lz] of [
    [-4, -4],
    [4, -4],
    [-4, 4],
    [4, 4],
  ]) {
    model.box(cx + lx, base, cz + lz, cx + lx, base + 4, cz + lz, M.MetalDark);
  }
  for (let y = base + 5; y < base + 17; y++) {
    for (let dz = -6; dz <= 6; dz++) {
      for (let dx = -6; dx <= 6; dx++) {
        if (dx * dx + dz * dz > 38) continue;
        model.set(
          cx + dx,
          y,
          cz + dz,
          y === base + 16 || (y - base) % 4 === 0 ? M.MetalDark : M.Rust
        );
      }
    }
  }
}

function chimney(model: VoxelModel, cx: number, base: number, cz: number): void {
  for (let y = base; y < model.sy; y++) {
    const top = model.sy - y;
    const band =
      top <= 4 || (top > 8 && top <= 12) ? M.StripeRed : top <= 12 ? M.StripeWhite : M.BrickRed;
    for (let dz = -4; dz <= 4; dz++) {
      for (let dx = -4; dx <= 4; dx++) {
        const r = dx * dx + dz * dz;
        if (r > 17) continue;
        model.set(cx + dx, y, cz + dz, y === model.sy - 1 && r < 6 ? 0 : band);
      }
    }
  }
}

const glyphs: Record<string, string[]> = {
  Т: ['111', '010', '010', '010', '010'],
  А: ['010', '101', '111', '101', '101'],
  К: ['101', '110', '100', '110', '101'],
  С: ['111', '100', '100', '100', '111'],
  И: ['1001', '1001', '1011', '1101', '1001'],
  Г: ['111', '100', '100', '100', '100'],
  Р: ['110', '101', '110', '100', '100'],
  Ж: ['10101', '10101', '01110', '10101', '10101'],
};

/** A rooftop sign over the depot's doors: "ТАКСИ" in raised black letters on yellow. */
function taxiSign(model: VoxelModel, W: number, H: number, D: number): void {
  const text = 'ТАКСИ';
  const scale = 2;
  const width = [...text].reduce(
    (sum, letter) => sum + (glyphs[letter][0].length + 1) * scale,
    scale
  );
  const left = (W - width) >> 1;
  const bottom = H + 3;
  const z = D - 4;
  model.box(left, bottom, z, left + width - 1, bottom + 5 * scale + 3, z, M.SignYellow);
  for (const post of [left + 3, left + width - 4])
    model.box(post, H, z - 1, post, bottom, z - 1, M.MetalDark);
  let cursor = left + scale;
  for (const letter of text) {
    const glyph = glyphs[letter];
    for (const [row, line] of glyph.entries()) {
      for (const [column, bit] of [...line].entries()) {
        if (bit !== '1') continue;
        const y = bottom + 2 + (4 - row) * scale;
        model.box(
          cursor + column * scale,
          y,
          z + 1,
          cursor + column * scale + scale - 1,
          y + scale - 1,
          z + 1,
          M.SignBlack
        );
      }
    }
    cursor += (glyph[0].length + 1) * scale;
  }
}

function treeModel(variant: number): VoxelModel {
  const size = 17;
  const model = new VoxelModel(size, 26, size);
  const c = size >> 1;
  const trunk = 7 + variant;
  model.box(c - 1, 0, c - 1, c, trunk + 2, c, M.Trunk);
  const blobs: [number, number, number, number][] = [
    [0, trunk + 5, 0, 5.2 + (variant % 2) * 0.6],
    [-3 + variant, trunk + 3, 2, 3.8],
    [3, trunk + 4, -2 + (variant % 3), 3.6],
    [0, trunk + 9, 0, 3.4 + (variant % 2)],
  ];
  for (let y = 0; y < model.sy; y++) {
    for (let z = 0; z < size; z++) {
      for (let x = 0; x < size; x++) {
        for (const [bx, by, bz, r] of blobs) {
          const d = (x - c - bx) ** 2 + (y - by) ** 2 + (z - c - bz) ** 2;
          if (d > r * r) continue;
          const h = hash3(x, y, z, variant);
          if (d > (r - 1) * (r - 1) && h < 0.35) continue; // a ragged outline
          const shade = (y - by) / r + (h - 0.5) * 0.9;
          model.set(x, y, z, shade > 0.35 ? M.LeafLight : shade < -0.3 ? M.LeafDark : M.Leaf);
          break;
        }
      }
    }
  }
  return model;
}

/** A street lamp whose arm points 0 = +x, 1 = +z, 2 = -x, 3 = -z. */
function lampModel(facing: number): VoxelModel {
  const size = 13;
  const model = new VoxelModel(size, 20, size);
  const c = size >> 1;
  const [dx, dz] = [
    [1, 0],
    [0, 1],
    [-1, 0],
    [0, -1],
  ][facing];
  model.box(c, 0, c, c, 0, c, M.MetalDark);
  model.box(c, 1, c, c, 17, c, M.Metal);
  for (let i = 1; i <= 5; i++) model.set(c + dx * i, 17, c + dz * i, M.Metal);
  for (let i = 4; i <= 6; i++) {
    model.set(c + dx * i, 18, c + dz * i, M.MetalDark);
    model.set(c + dx * i, 16, c + dz * i, M.Lamp);
    model.set(c + dx * i + dz, 17, c + dz * i + dx, M.MetalDark);
    model.set(c + dx * i - dz, 17, c + dz * i - dx, M.MetalDark);
  }
  return model;
}

/** A shipping container lying along x or z, with corrugated sides and end doors. */
function containerModel(along: 'x' | 'z', color: M): VoxelModel {
  const length = 24;
  const width = 10;
  const height = 10;
  const model = new VoxelModel(
    along === 'x' ? length : width,
    height,
    along === 'x' ? width : length
  );
  for (let l = 0; l < length; l++) {
    for (let w = 0; w < width; w++) {
      for (let y = 0; y < height; y++) {
        const side = w === 0 || w === width - 1;
        // Every other column of the side walls is pushed in: real corrugation, with AO.
        if (side && l % 2 === 1 && y > 0 && y < height - 1 && l > 0 && l < length - 1) continue;
        let material = color;
        if (l === length - 1 && (w === 4 || w === 5 || ((w === 2 || w === 7) && y > 1 && y < 8)))
          material = M.MetalDark;
        if (y === 0) material = M.MetalDark;
        if (along === 'x') model.set(l, y, w, material);
        else model.set(w, y, l, material);
      }
    }
  }
  return model;
}

/** The low striped barrier along the district's limit. */
function barrier(limit: number): Placed[] {
  const thick = 3;
  const length = Math.round((limit * 2) / voxelSize) + thick * 2;
  const start = toVoxel(-limit) - thick;
  const pieces: Placed[] = [];
  for (const [along, side] of [
    ['x', -1],
    ['x', 1],
    ['z', -1],
    ['z', 1],
  ] as const) {
    const model = new VoxelModel(along === 'x' ? length : thick, 4, along === 'x' ? thick : length);
    model.box(0, 0, 0, model.sx - 1, 3, model.sz - 1, (x, y, z) => {
      const l = along === 'x' ? x : z;
      return y >= 2 && Math.floor(l / 8) % 2 === 0 ? M.BarrierStripe : M.Barrier;
    });
    const edge = side < 0 ? toVoxel(-limit) - thick : toVoxel(limit);
    pieces.push(
      along === 'x' ? { model, x: start, y: 2, z: edge } : { model, x: edge, y: 2, z: start }
    );
  }
  return pieces;
}
