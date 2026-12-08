import district from '../../../../WsServer/WsServer/Games/City/District.json';
import { mergeMeshes, meshModel, type MeshData, type Palette } from '../../voxel/Mesher';
import { hash3, VoxelModel, voxelSize } from '../../voxel/VoxelModel';
import { buildingMargin, buildingModel, glyph, type Building } from './Buildings';
import { cityPalette, M } from './Materials';
import {
  barrierModel,
  containerModel,
  lampModel,
  lampReach,
  outskirtModel,
  planterModel,
  ventModel,
  wallModel,
} from './Props';

export { voxelSize };
export { massing, type Building, type Mass } from './Buildings';
/** Half the drawn world in world units: the district plus the city beyond its wall. */
export const worldHalf = 144;
const cells = (worldHalf * 2) / voxelSize;
const tile = 32;
const chunk = 128;

export interface Prop {
  kind: string;
  x: number;
  z: number;
  width: number;
  depth: number;
}

export interface Zone {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
}

/** District.json (made by tools/city/district.mjs): the same map the server drives on. */
export const cityMap = district as {
  limit: number;
  roadCenters: number[];
  roadWidth: number;
  /** The sidewalk's width beyond the road's edge. */
  sidewalk: number;
  /** Where a car stops to use the garage. */
  garage: Zone;
  /** The spawn bays: rows of `perRow`, `step` apart, from (x, z); noses to +x. */
  bays: { x: number; z: number; step: number; perRow: number };
  buildings: Building[];
  props: Prop[];
};

/** The spawn bay of this number (the server's CityMap.Bay). */
export function bay(index: number): { x: number; z: number } {
  const { x, z, step, perRow } = cityMap.bays;
  return { x: x + (index % perRow) * step, z: z + Math.floor(index / perRow) * step };
}

const toVoxel = (world: number) => Math.floor((world + worldHalf) / voxelSize);
const toWorld = (voxel: number) => (voxel + 0.5) * voxelSize - worldHalf;

/** A model placed in a voxel scene: where its voxel (0, 0, 0) sits, in the scene's voxels. */
export interface Placed {
  model: VoxelModel;
  x: number;
  y: number;
  z: number;
  /** A shared model meshed once and moved into place (lamps, planters, containers). */
  shared?: MeshData;
  /** Big enough to hide a car: the car's silhouette shows through it (buildings). */
  occluder?: boolean;
}

/** The ground of a voxel scene: columns of voxels, meshed in square tiles. */
export interface SceneGround {
  /** Size in voxels: whole chunks (`sceneChunk`) on both sides. */
  readonly sx: number;
  readonly sz: number;
  /** The world x / z of voxel (0, 0)'s corner. */
  readonly x0: number;
  readonly z0: number;
  /** Each column's height in voxels (x + z · sx). */
  readonly height: Uint8Array;
  /** The ground's voxels in the tile whose first column is (tx, tz). */
  tile(tx: number, tz: number, size: number): VoxelModel;
}

/** The side of a mesh chunk, in voxels. */
export const sceneChunk = chunk;

/**
 * Places shared models: each key is meshed once (no face culling against its
 * neighbours) and every copy is moved into place. Positions are the model's bottom
 * centre, in the scene's voxels.
 */
export function sharedPlacer(
  palette: Palette,
  placed: Placed[]
): (key: string, make: () => VoxelModel, x: number, y: number, z: number) => void {
  const shared = new Map<string, Placed>();
  return (key, make, x, y, z) => {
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
}

/**
 * Meshes a scene — the ground in tiles, then every placed model with the faces hidden by
 * its neighbours culled — into chunks; occluders apart from the rest.
 */
export function meshScene(
  ground: SceneGround,
  placed: readonly Placed[],
  palette: Palette
): { chunks: MeshData[]; occluders: MeshData[] } {
  const { sx, sz, x0, z0, height } = ground;
  // Spatial index of everything placed, for face culling and contact shadows between models.
  const bucket = 32;
  const bx = Math.ceil(sx / bucket);
  const bz = Math.ceil(sz / bucket);
  const index: Placed[][] = Array.from({ length: bx * bz }, () => []);
  for (const item of placed) {
    const fx = Math.max(0, Math.floor(item.x / bucket));
    const fz = Math.max(0, Math.floor(item.z / bucket));
    const tx = Math.min(bx - 1, Math.floor((item.x + item.model.sx - 1) / bucket));
    const tz = Math.min(bz - 1, Math.floor((item.z + item.model.sz - 1) / bucket));
    for (let z = fz; z <= tz; z++) for (let x = fx; x <= tx; x++) index[x + z * bx].push(item);
  }
  const solid = (x: number, y: number, z: number): boolean => {
    if (x < 0 || z < 0 || x >= sx || z >= sz || y < 0) return false;
    if (y < height[x + z * sx]) return true;
    for (const item of index[Math.floor(x / bucket) + Math.floor(z / bucket) * bx]) {
      if (item.model.get(x - item.x, y - item.y, z - item.z)) return true;
    }
    return false;
  };

  const cx = Math.ceil(sx / chunk);
  const cz = Math.ceil(sz / chunk);
  type Part = { mesh: MeshData; offset?: [number, number, number] };
  const parts: Part[][] = Array.from({ length: cx * cz }, () => []);
  const occluderParts: Part[][] = Array.from({ length: cx * cz }, () => []);
  const chunkOf = (x: number, z: number) =>
    Math.min(cx - 1, Math.max(0, Math.floor(x / chunk))) +
    Math.min(cz - 1, Math.max(0, Math.floor(z / chunk))) * cx;
  const at = (x: number, y: number, z: number): [number, number, number] => [
    x * voxelSize + x0,
    y * voxelSize,
    z * voxelSize + z0,
  ];

  for (let tz = 0; tz < sz; tz += tile) {
    for (let tx = 0; tx < sx; tx += tile) {
      const model = ground.tile(tx, tz, tile);
      parts[chunkOf(tx, tz)].push({
        mesh: meshModel(model, {
          palette,
          voxelSize,
          origin: [tx, 0, tz],
          outside: solid,
          skipBottom: true,
        }),
        offset: [x0, 0, z0],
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
      offset: item.shared ? at(item.x, item.y, item.z) : [x0, 0, z0],
    });
  }
  return {
    chunks: parts.filter(list => list.length).map(list => mergeMeshes(list)),
    occluders: occluderParts.filter(list => list.length).map(list => mergeMeshes(list)),
  };
}

export interface CityMeshes {
  chunks: MeshData[];
  /** Buildings, apart from the rest: only these show a hidden car's silhouette. */
  occluders: MeshData[];
  /** Height of the ground surface (road, sidewalk, yard) at a world point. */
  groundTop: (x: number, z: number) => number;
}

/** Builds the whole district from District.json as voxels and meshes it in chunks. */
export function buildCity(palette: Palette = cityPalette()): CityMeshes {
  const ground = new Ground();
  const placed: Placed[] = [];
  const { limit, buildings, props } = cityMap;

  for (const [index, building] of buildings.entries()) {
    const model = buildingModel(building, index);
    placed.push({
      model,
      x: toVoxel(building.x - building.width / 2) - buildingMargin,
      y: 1,
      z: toVoxel(building.z - building.depth / 2) - buildingMargin,
      occluder: true,
    });
    ground.footprint(building.x, building.z, building.width, building.depth, 2.2, M.Concrete);
    ground.lower(building.x, building.z, building.width, building.depth);
  }

  const instance = sharedPlacer(palette, placed);

  for (const [index, prop] of props.entries()) {
    const x = toVoxel(prop.x);
    const z = toVoxel(prop.z);
    const along = prop.width >= prop.depth ? 'x' : 'z';
    if (prop.kind === 'tree') {
      instance(`planter${index % 4}`, () => planterModel(index % 4), x, 2, z);
    } else if (prop.kind === 'lamp') {
      const facing = lampFacing(prop);
      instance(`lamp${facing}`, () => lampModel(facing), x, 2, z);
      const [dx, dz] = [
        [1, 0],
        [0, 1],
        [-1, 0],
        [0, -1],
      ][facing];
      ground.light(prop.x + dx * lampReach * voxelSize, prop.z + dz * lampReach * voxelSize, 4.2);
    } else if (prop.kind === 'vent') {
      instance('vent', ventModel, x, 2, z);
    } else if (prop.kind === 'barrier') {
      instance(`barrier${along}`, () => barrierModel(along), x, 2, z);
    } else if (prop.kind === 'container') {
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

  placed.push(...cityWall(limit));
  const from = limit + 4;
  const world = { minX: -worldHalf, maxX: worldHalf, minZ: -worldHalf, maxZ: worldHalf };
  const keepOut = { minX: -from, maxX: from, minZ: -from, maxZ: from };
  for (const block of outskirts(keepOut, limit, -limit, world)) {
    instance(block.key, block.make, toVoxel(block.x), 2, toVoxel(block.z));
  }

  return {
    ...meshScene(ground, placed, palette),
    groundTop: (x, z) => {
      const vx = toVoxel(x);
      const vz = toVoxel(z);
      if (vx < 0 || vz < 0 || vx >= cells || vz >= cells) return 0;
      return ground.height[vx + vz * cells] * voxelSize;
    },
  };
}

const isYard = (top: number) =>
  top === M.Gravel || top === M.GravelDark || top === M.Dirt || top === M.Scrap;

/** The ground as columns: how high each one is and what its top is made of. */
class Ground implements SceneGround {
  readonly sx = cells;
  readonly sz = cells;
  readonly x0 = -worldHalf;
  readonly z0 = -worldHalf;
  readonly height = new Uint8Array(cells * cells);
  readonly top = new Uint8Array(cells * cells);
  private readonly bits = new Uint8Array(cells * cells);

  constructor() {
    const { limit, roadCenters, roadWidth, sidewalk } = cityMap;
    const half = roadWidth / 2;
    const walk = half + sidewalk;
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
        // The yards inside the blocks (and the ground beyond the wall): gravel and dirt.
        this.height[i] = 2;
        const h = hash3(vx, 0, vz);
        const patch = hash3(Math.floor(vx / 7), 3, Math.floor(vz / 7));
        this.top[i] = patch > 0.8 ? M.GravelDark : patch < 0.1 ? M.Dirt : M.Gravel;
        if (h < 0.02) this.bits[i] = h < 0.003 ? M.Scrap : M.Debris;
      }
    }
  }

  /** Paves the ground under and around a box (buildings sit one layer lower). */
  footprint(x: number, z: number, width: number, depth: number, apron: number, top: M): void {
    for (let vz = toVoxel(z - depth / 2 - apron); vz < toVoxel(z + depth / 2 + apron); vz++) {
      for (let vx = toVoxel(x - width / 2 - apron); vx < toVoxel(x + width / 2 + apron); vx++) {
        if (vx < 0 || vz < 0 || vx >= cells || vz >= cells) continue;
        const i = vx + vz * cells;
        if (!isYard(this.top[i])) continue;
        this.top[i] = hash3(i, 9, 0) < 0.14 ? M.ConcreteDark : top;
        this.bits[i] = 0;
      }
    }
  }

  /**
   * A street lamp's light on the ground: asphalt and paving turn warm round the point
   * under its head, thinning out in a dither towards the edge.
   */
  light(x: number, z: number, radius: number): void {
    for (let vz = toVoxel(z - radius); vz <= toVoxel(z + radius); vz++) {
      for (let vx = toVoxel(x - radius); vx <= toVoxel(x + radius); vx++) {
        if (vx < 0 || vz < 0 || vx >= cells || vz >= cells) continue;
        const d = Math.hypot(toWorld(vx) - x, toWorld(vz) - z) / radius;
        if (d > 1 || hash3(vx, 17, vz) < d * d * 1.1) continue;
        const i = vx + vz * cells;
        const top = this.top[i];
        if (top === M.Asphalt || top === M.AsphaltPatch) this.top[i] = M.AsphaltLit;
        else if (top === M.Paving || top === M.PavingDark) this.top[i] = M.PavingLit;
      }
    }
  }

  tile(tx: number, tz: number, size: number): VoxelModel {
    const model = new VoxelModel(size, 3, size);
    for (let z = 0; z < size; z++) {
      for (let x = 0; x < size; x++) {
        const i = tx + x + (tz + z) * cells;
        const h = this.height[i];
        const top = this.top[i];
        const base = isYard(top)
          ? M.Dirt
          : top === M.Curb || top === M.Paving || top === M.PavingDark || top === M.PavingLit
            ? M.Curb
            : h === 1
              ? M.Asphalt
              : top;
        for (let y = 0; y < h; y++) model.set(x, y, z, y === h - 1 ? top : base);
        if (this.bits[i]) model.set(x, h, z, this.bits[i]);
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

/** Standing water: blobs of it on the asphalt, more along the gutters. */
function puddle(x: number, z: number, across: number, half: number): boolean {
  const n =
    hash3(Math.floor(x / 3), 21, Math.floor(z / 3)) * 0.6 +
    hash3(Math.floor(x / 1.25), 22, Math.floor(z / 1.25)) * 0.4;
  const gutter = Math.abs(across) > half - 1.6 ? 0.12 : 0;
  return n < 0.05 + gutter * 0.6;
}

/** The road surface: worn lines, crossings, drains, puddles, the taxi rank, patches. */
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
    hash3(Math.floor(x / 2.5), 5, Math.floor(z / 2.5)) < 0.04 ? M.AsphaltPatch : M.Asphalt;
  const worn = (line: M) => (hash3(Math.floor(x * 4), 23, Math.floor(z * 4)) < 0.07 ? patch : line);
  if (onX && onZ) {
    // A manhole in the middle of every intersection.
    const r = Math.hypot(x - nearX, z - nearZ);
    if (r < 1.1) return r > 0.85 || Math.floor((x - nearX) * 4) % 2 === 0 ? M.Grate : M.MetalDark;
    return puddle(x, z, 0, half) ? M.Puddle : patch;
  }
  // Along the road: `along` runs with traffic, `across` from the centre line.
  const across = onX ? x - nearX : z - nearZ;
  const along = onX ? z : x;
  const crossing = nearest(cityMap.roadCenters, along);
  const fromCrossing = Math.abs(along - crossing);

  // The garage pad: a marked box with «ГАРАЖ» on the asphalt, in place of the rank's bays.
  const pad = garageMark(x, z);
  if (pad !== null) return pad ? M.LineGarage : patch;
  // The taxi rank on the spawn bays: a yellow box with a bay per car.
  const rank = taxiRank;
  if (!onX && x > rank.minX && x < rank.maxX && z > rank.minZ && z < rank.maxZ) {
    const edge =
      x < rank.minX + 0.3 || x > rank.maxX - 0.3 || z < rank.minZ + 0.3 || z > rank.maxZ - 0.3;
    const { step } = cityMap.bays;
    const across = (((x - rank.minX) % step) + step) % step;
    return edge ? worn(M.LineYellow) : across < 0.25 ? worn(M.LineWhite) : patch;
  }
  // Crossings: diagonal yellow-and-black hazard paint.
  if (fromCrossing >= half + 0.5 && fromCrossing < walk - 0.25) {
    if (Math.abs(across) >= half - 0.5) return patch;
    return ((Math.floor((x + z) / 1.25) % 2) + 2) % 2 === 0 ? M.Hazard : M.HazardBlack;
  }
  if (fromCrossing < walk) return patch;
  const a = Math.abs(across);
  // Drains at the gutter, one every 12 along.
  if (a > half - 0.75 && ((along % 12) + 12) % 12 < 1) return M.Grate;
  if (a < 0.25 && ((along % 4) + 4) % 4 < 2) return worn(M.LineYellow);
  if (a >= half - 1.25 && a < half - 1) return worn(M.LineWhite);
  return puddle(x, z, across, half) ? M.Puddle : patch;
}

/**
 * Where the car stands to use the garage (the server's zone; part of it is the sidewalk).
 * Only painted — nothing here changes collisions.
 */
export const garageZone: Zone = cityMap.garage;

/** The painted box round the spawn bays (two rows, a bay per car). */
const taxiRank: Zone = (() => {
  const { x, z, step, perRow } = cityMap.bays;
  const half = cityMap.roadWidth / 2;
  const road = nearest(cityMap.roadCenters, z);
  return {
    minX: x - step / 2,
    maxX: x + (perRow - 0.5) * step,
    minZ: z - step / 2,
    maxZ: Math.min(road + half - 0.5, z + step * 1.5),
  };
})();

const garageText = 'ГАРАЖ';
const garageGlyph = 0.5;

/** The garage pad's paint at a road point: true = marking, false = bare, null = not the pad. */
function garageMark(x: number, z: number): boolean | null {
  const { minX, maxX, maxZ } = garageZone;
  // The road's edge: the zone's first metre is the sidewalk.
  const minZ = nearest(cityMap.roadCenters, maxZ) - cityMap.roadWidth / 2;
  if (x < minX || x >= maxX || z < minZ || z >= maxZ) return null;
  const edge = 0.25;
  if (x < minX + edge || x >= maxX - edge || z >= maxZ - edge) return true;
  // The letters read from the camera's side: along +x, their tops towards -z.
  const columns = [...garageText].reduce((sum, letter) => sum + glyph(letter)[0].length + 1, -1);
  const left = (minX + maxX) / 2 - (columns * garageGlyph) / 2;
  const top = (minZ + maxZ) / 2 - (5 * garageGlyph) / 2;
  const row = Math.floor((z - top) / garageGlyph);
  let column = Math.floor((x - left) / garageGlyph);
  if (row < 0 || row >= 5 || column < 0) return false;
  for (const letter of garageText) {
    const rows = glyph(letter);
    if (column < rows[0].length) return rows[row][column] === '1';
    column -= rows[0].length + 1;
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

/** The wall along the district's limit. */
function cityWall(limit: number): Placed[] {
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
    const model = wallModel(along, length);
    const edge = side < 0 ? toVoxel(-limit) - thick : toVoxel(limit);
    pieces.push(
      along === 'x' ? { model, x: start, y: 2, z: edge } : { model, x: edge, y: 2, z: start }
    );
  }
  return pieces;
}

/**
 * The city beyond a wall: dark blocks of every height — except to the south, where a
 * tall one would hide the last stretch of street from the camera. A few shapes, each
 * meshed once and placed many times. `keepOut` stays empty; south of `low` only sheds,
 * north of `high` the tallest towers. Positions are the blocks' world centres.
 */
export function outskirts(
  keepOut: Zone,
  low: number,
  high: number,
  extent: Zone
): { key: string; make: () => VoxelModel; x: number; z: number }[] {
  const blocks: { key: string; make: () => VoxelModel; x: number; z: number }[] = [];
  const step = 14;
  const footprints = [
    [8, 10],
    [10, 12],
    [12, 8],
  ] as const;
  for (let gz = extent.minZ; gz < extent.maxZ; gz += step) {
    for (let gx = extent.minX; gx < extent.maxX; gx += step) {
      const [width, depth] = footprints[Math.floor(hash3(gx, 1, gz) * 3)];
      const x = gx + (step - width) / 2;
      const z = gz + (step - depth) / 2;
      const inside =
        x + width > keepOut.minX &&
        x < keepOut.maxX &&
        z + depth > keepOut.minZ &&
        z < keepOut.maxZ;
      if (inside || hash3(gx, 3, gz) < 0.15) continue;
      // South: low sheds only; elsewhere towers, taller further north.
      const pick = Math.floor(hash3(gx, 4, gz) * 3);
      const height = z > low ? [3, 4, 5][pick] : z < high ? [18, 26, 34][pick] : [12, 16, 22][pick];
      const key = `outskirt${width}x${depth}x${height}`;
      blocks.push({
        key,
        make: () =>
          outskirtModel(
            Math.round(width / voxelSize),
            Math.round(height / voxelSize),
            Math.round(depth / voxelSize),
            width * 7 + height
          ),
        x: x + width / 2,
        z: z + depth / 2,
      });
    }
  }
  return blocks;
}
