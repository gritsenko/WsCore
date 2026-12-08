import { meshModel, type MeshData } from '../../voxel/Mesher';
import { hash3, VoxelModel } from '../../voxel/VoxelModel';
import { voxelSize } from './CityWorld';
import { cityPalette, M } from './Materials';

/** What a car looks like: the three cars of Cars.json (by id) and the city's traffic. */
export enum CarLook {
  Taxi = 0,
  Van = 1,
  Sports = 2,
  /** An NPC's hatchback: no sign, no checkers — never a player's car. */
  Civilian = 3,
}

/** Muted paints for traffic, apart from the drivers' bright ones (`CityNpc.color` indexes it). */
export const trafficPaints = [
  0x7c8791, 0x9a8f7a, 0x5f6f66, 0x8c6f6a, 0x6a7389, 0xa7a39a, 0x4f5660, 0x86795f,
] as const;

export function trafficPaint(color: number): number {
  const count = trafficPaints.length;
  return trafficPaints[(((color | 0) % count) + count) % count];
}

/** Damage shows in steps: 0 = whole, 1 from 35 %, 2 from 70 %. */
export function damageStep(damage: number | undefined): 0 | 1 | 2 {
  const percent = damage ?? 0;
  return percent >= 70 ? 2 : percent >= 35 ? 1 : 0;
}

/**
 * Retro-futurist cars, as the 1980s drew the future: flat panels and wedges, skirts over the
 * rear wheels, light bars across the whole nose and tail, a neon strip along the sills.
 * Every car is 9 voxels wide (2.25 world units); its nose points to −z, the way a car with
 * heading 0 drives.
 */

/** A pair of tyres across the car at `z` (3 long); `skirt` hides all but their bottom. */
function axle(model: VoxelModel, z: number, skirt = false): void {
  const W = model.sx;
  for (const x of [0, W - 1]) {
    model.box(x, 0, z, x, skirt ? 1 : 2, z + 2, M.Tire);
    if (!skirt) model.set(x, 1, z + 1, M.Rim);
  }
  model.box(1, 0, z, W - 2, 0, z + 2, M.Tire);
}

/** The chassis: a dark sill with a neon strip along both sides, between the wheels. */
function chassis(
  model: VoxelModel,
  from: number,
  to: number,
  glowFrom: number,
  glowTo: number
): void {
  const W = model.sx;
  model.box(1, 1, from, W - 2, 1, to, M.CarTrim);
  for (const x of [0, W - 1]) model.box(x, 1, glowFrom, x, 1, glowTo, M.CarLightStrip);
}

/** A light bar across the nose (headlights) or the tail at layer `y`. */
function lightBar(model: VoxelModel, y: number, z: number, material: M, inset = 1): void {
  model.box(inset, y, z, model.sx - 1 - inset, y, z, material);
}

/** The taxi «Шашка», 9 × 9 × 18: a chunky wedge sedan, checkers, a roof sign. */
export function taxiModel(): VoxelModel {
  const W = 9;
  const L = 18;
  const model = new VoxelModel(W, 9, L);
  axle(model, 2);
  axle(model, L - 6, true);
  chassis(model, 1, L - 2, 5, L - 7);
  // The lower body; skirts over the rear wheels.
  model.box(0, 2, 1, W - 1, 3, L - 2, M.CarBody);
  model.box(1, 2, 0, W - 2, 3, 0, M.CarBody);
  model.box(1, 2, L - 1, W - 2, 3, L - 1, M.CarBody);
  for (const x of [0, W - 1]) model.box(x, 1, L - 7, x, 1, L - 3, M.CarBody);
  lightBar(model, 3, 0, M.Headlight);
  lightBar(model, 3, L - 1, M.Taillight);
  model.box(1, 2, 0, W - 2, 2, 0, M.CarTrim);
  model.box(1, 2, L - 1, W - 2, 2, L - 1, M.CarTrim);
  // The checker band along both sides.
  for (let z = 1; z < L - 1; z++) {
    for (const x of [0, W - 1]) model.set(x, 3, z, z % 2 ? M.CheckerBlack : M.Checker);
  }
  // The wedge: a long flat hood, stepped up to the cabin.
  model.box(1, 4, 1, W - 2, 4, 5, M.CarBody);
  model.box(1, 4, 6, W - 2, 6, 12, M.CarGlass);
  model.box(2, 4, 7, W - 3, 5, 11, M.CarBodyDark);
  model.box(1, 6, 6, W - 2, 6, 6, M.CarBody); // the windscreen's top edge
  for (const x of [1, W - 2]) model.box(x, 4, 9, x, 6, 9, M.CarBody);
  model.box(1, 7, 7, W - 2, 7, 12, M.CarBody);
  // The deck and two little fins.
  model.box(1, 4, 13, W - 2, 4, L - 2, M.CarBody);
  for (const x of [1, W - 2]) model.box(x, 5, L - 4, x, 5, L - 2, M.CarBodyDark);
  // The roof sign: a slanted light box.
  model.box(2, 8, 9, W - 3, 8, 10, M.TaxiSign);
  model.set(4, 8, 8, M.TaxiSign);
  return model;
}

/** The van «Атлант», 9 × 11 × 18: a cab-over box with ribbed sides and an amber beacon. */
export function vanModel(): VoxelModel {
  const W = 9;
  const L = 18;
  const model = new VoxelModel(W, 11, L);
  axle(model, 2);
  axle(model, L - 6);
  chassis(model, 0, L - 1, 5, L - 7);
  // The body runs the whole length: the cab is over the front wheels.
  model.box(0, 2, 0, W - 1, 8, L - 1, M.CarBody);
  // Ribs along the cargo box.
  for (let z = 6; z < L - 1; z += 3)
    for (const x of [0, W - 1]) model.box(x, 3, z, x, 8, z, M.CarBodyDark);
  // The cab: a tall flat windscreen, side windows, a dark band under them.
  model.box(1, 5, 0, W - 2, 7, 0, M.CarGlass);
  for (const x of [0, W - 1]) model.box(x, 5, 1, x, 7, 3, M.CarGlass);
  model.box(0, 4, 0, W - 1, 4, 4, M.CarBodyDark);
  lightBar(model, 3, 0, M.Headlight);
  model.box(1, 2, 0, W - 2, 2, 0, M.CarTrim);
  lightBar(model, 3, L - 1, M.Taillight);
  model.box(4, 2, L - 1, 4, 8, L - 1, M.CarTrim); // the rear doors' seam
  // The roof: a raised rim and a beacon over the cab.
  model.box(1, 9, 1, W - 2, 9, L - 2, M.CarBodyDark);
  model.box(3, 10, 2, W - 4, 10, 3, M.NeonAmber);
  return model;
}

/** The sports car «Импульс», 9 × 6 × 17: a low knife-edge wedge, a bubble canopy, fins. */
export function sportsModel(): VoxelModel {
  const W = 9;
  const L = 17;
  const model = new VoxelModel(W, 6, L);
  axle(model, 2, true);
  axle(model, L - 5, true);
  chassis(model, 0, L - 1, 1, L - 2);
  // The wedge: a sharp low nose rising towards the tail; skirts over every wheel.
  model.box(0, 2, 1, W - 1, 2, L - 2, M.CarBody);
  model.box(1, 2, 0, W - 2, 2, 0, M.CarTrim);
  model.box(1, 2, L - 1, W - 2, 2, L - 1, M.Taillight);
  model.box(1, 3, 3, W - 2, 3, L - 1, M.CarBody);
  model.box(0, 3, 8, W - 1, 3, L - 2, M.CarBody);
  // Headlights: two slits in the nose.
  for (const x of [1, 2, W - 3, W - 2]) model.set(x, 2, 0, M.Headlight);
  // A stripe down the middle.
  model.box(4, 2, 0, 4, 2, 2, M.Checker);
  model.box(4, 3, 3, 4, 3, 5, M.Checker);
  // The canopy: a glass bubble set back.
  model.box(2, 4, 6, W - 3, 4, 11, M.CarGlass);
  model.box(3, 5, 7, W - 4, 5, 10, M.CarGlass);
  model.box(3, 4, 8, W - 4, 4, 10, M.CarBodyDark);
  // Fins at the tail with a light strip between.
  for (const x of [0, W - 1]) model.box(x, 4, L - 4, x, 5, L - 1, M.Spoiler);
  model.box(1, 4, L - 1, W - 2, 4, L - 1, M.CarLightStrip);
  return model;
}

/** A traffic car, 9 × 7 × 15: an angular hatchback in a muted paint. */
export function civilianModel(): VoxelModel {
  const W = 9;
  const L = 15;
  const model = new VoxelModel(W, 7, L);
  axle(model, 2);
  axle(model, L - 5, true);
  model.box(1, 1, 1, W - 2, 1, L - 2, M.CarTrim);
  model.box(0, 2, 1, W - 1, 3, L - 2, M.CarBody);
  model.box(1, 2, 0, W - 2, 3, 0, M.CarBody);
  model.box(1, 2, L - 1, W - 2, 3, L - 1, M.CarBody);
  for (const x of [0, W - 1]) model.box(x, 1, L - 5, x, 1, L - 3, M.CarBody);
  lightBar(model, 3, 0, M.Headlight, 2);
  lightBar(model, 3, L - 1, M.Taillight);
  for (const x of [0, W - 1]) model.box(x, 2, 2, x, 2, L - 3, M.CarBodyDark);
  // A flat hood and a cabin running back to a cut-off tail.
  model.box(1, 4, 1, W - 2, 4, 3, M.CarBody);
  model.box(1, 4, 4, W - 2, 5, L - 3, M.CarGlass);
  model.box(2, 4, 5, W - 3, 5, L - 4, M.CarBodyDark);
  for (const x of [1, W - 2]) model.box(x, 4, 8, x, 5, 8, M.CarBody);
  model.box(1, 4, L - 2, W - 2, 5, L - 2, M.CarBody);
  model.box(1, 6, 5, W - 2, 6, L - 3, M.CarBody);
  return model;
}

const builders: Record<CarLook, () => VoxelModel> = {
  [CarLook.Taxi]: taxiModel,
  [CarLook.Van]: vanModel,
  [CarLook.Sports]: sportsModel,
  [CarLook.Civilian]: civilianModel,
};

/** A player's car model id (Cars.json) as a look; unknown ids are drawn as the taxi. */
export function playerLook(model: number | undefined): CarLook {
  return model === CarLook.Van || model === CarLook.Sports ? model : CarLook.Taxi;
}

/**
 * Batters a car in place: scorched and dented paint, cracked glass, a dead headlight, and
 * from the second step knocked-out voxels at the corners and a missing sign or spoiler end.
 * Stable: the same car is always damaged the same way.
 */
export function batter(model: VoxelModel, step: 1 | 2): void {
  const scorched = step === 1 ? 0.12 : 0.26;
  const cracked = step === 1 ? 0.22 : 0.55;
  const lost = step === 1 ? 0.02 : 0.1;
  for (let z = 0; z < model.sz; z++) {
    for (let y = 1; y < model.sy; y++) {
      for (let x = 0; x < model.sx; x++) {
        const material = model.get(x, y, z);
        if (!material) continue;
        const h = hash3(x, y, z, 77);
        // The ends and the corners take the hits.
        const end = Math.min(z, model.sz - 1 - z) < 3 ? 2.2 : 1;
        if (material === M.CarBody || material === M.CarBodyDark || material === M.Checker) {
          const outer = x === 0 || x === model.sx - 1 || z === 0 || z === model.sz - 1;
          if (outer && y > 1 && h < lost * end) model.set(x, y, z, 0);
          else if (h < scorched * end) model.set(x, y, z, M.CarScorch);
          else if (material === M.CarBody && h < scorched * end * 1.8)
            model.set(x, y, z, M.CarBodyDark);
        } else if (material === M.CarGlass) {
          if (h < cracked) model.set(x, y, z, M.CarGlassCracked);
        } else if (material === M.CarLightStrip) {
          if (h < (step === 2 ? 0.8 : 0.3)) model.set(x, y, z, M.LampDead);
        } else if (material === M.Headlight || material === M.Taillight) {
          if (step === 2 ? h < 0.75 : x < model.sx / 2 && z === 0) model.set(x, y, z, M.LampDead);
        } else if (material === M.TaxiSign) {
          model.set(x, y, z, step === 2 && x > model.sx / 2 ? 0 : M.LampDead);
        } else if (material === M.Spoiler && step === 2 && x > model.sx - 4 && y > 3) {
          model.set(x, y, z, 0);
        } else if (material === M.CarTrim && (z === 0 || z === model.sz - 1)) {
          if (step === 2 && x < model.sx / 2) model.set(x, y, z, 0);
        }
      }
    }
  }
}

/** The voxels of a car as it looks at a damage step. */
export function carModel(look: CarLook, step: 0 | 1 | 2 = 0): VoxelModel {
  const model = (builders[look] ?? taxiModel)();
  if (step) batter(model, step);
  return model;
}

const cache = new Map<string, MeshData>();

/**
 * A car meshed in one body colour, centred on its footprint with its wheels at y = 0.
 * Built on first use and kept: one mesh per look × colour × damage step.
 */
export function carMesh(look: CarLook, body: number, step: 0 | 1 | 2 = 0): MeshData {
  const key = `${look}:${body}:${step}`;
  const cached = cache.get(key);
  if (cached) return cached;
  const model = carModel(look, step);
  const mesh = meshModel(model, { palette: cityPalette(body), voxelSize, skipBottom: true });
  const cx = (model.sx * voxelSize) / 2;
  const cz = (model.sz * voxelSize) / 2;
  for (let i = 0; i < mesh.positions.length; i += 3) {
    mesh.positions[i] -= cx;
    mesh.positions[i + 2] -= cz;
  }
  cache.set(key, mesh);
  return mesh;
}

/** The whole taxi in one body colour. */
export function taxiMesh(body: number): MeshData {
  return carMesh(CarLook.Taxi, body);
}
