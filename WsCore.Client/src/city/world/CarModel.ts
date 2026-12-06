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

/** Four tyres sticking out of the body, with a lighter hub; `zs` are the axles' first voxels. */
function wheels(model: VoxelModel, zs: readonly number[], height = 2): void {
  const W = model.sx;
  for (const z of zs) {
    for (const x of [0, W - 1]) {
      model.box(x, 0, z, x, height, z + 2, M.Tire);
      model.set(x, 1, z + 1, M.Rim);
    }
    model.box(1, 0, z, W - 2, 0, z + 2, M.Tire);
  }
}

function lights(model: VoxelModel, y: number): void {
  const W = model.sx;
  const L = model.sz;
  for (const x of [1, W - 2]) {
    model.set(x, y, 0, M.Headlight);
    model.set(x, y, L - 1, M.Taillight);
  }
}

/**
 * A taxi, 9 × 8 × 17 voxels (2.25 × 4.25 world units). Its nose points to -z, the way a
 * car with heading 0 drives.
 */
export function taxiModel(): VoxelModel {
  const W = 9;
  const L = 17;
  const model = new VoxelModel(W, 8, L);
  // Chassis and lower body.
  model.box(1, 1, 1, W - 2, 1, L - 2, M.CarTrim);
  model.box(0, 2, 1, W - 1, 3, L - 2, M.CarBody);
  model.box(1, 2, 0, W - 2, 3, 0, M.CarBody);
  model.box(1, 2, L - 1, W - 2, 3, L - 1, M.CarBody);
  // Bumpers, lights.
  model.box(1, 1, 0, W - 2, 1, 0, M.CarTrim);
  model.box(1, 1, L - 1, W - 2, 1, L - 1, M.CarTrim);
  lights(model, 3);
  // The checker stripe along both sides.
  for (let z = 2; z < L - 2; z++) {
    for (const x of [0, W - 1]) model.set(x, 3, z, z % 2 ? M.CheckerBlack : M.Checker);
  }
  wheels(model, [3, L - 5]);
  // Hood, cabin, trunk.
  model.box(1, 4, 1, W - 2, 4, 4, M.CarBody);
  model.box(1, 4, 12, W - 2, 4, L - 2, M.CarBody);
  model.box(1, 4, 5, W - 2, 5, 11, M.CarGlass);
  model.box(2, 4, 6, W - 3, 5, 10, M.CarBodyDark);
  for (const x of [1, W - 2]) model.box(x, 4, 8, x, 5, 8, M.CarBody);
  model.box(1, 6, 6, W - 2, 6, 11, M.CarBody);
  // The roof sign.
  model.box(3, 7, 8, W - 4, 7, 9, M.TaxiSign);
  return model;
}

/** A delivery van, 9 × 11 × 18: a short sloped nose and a tall box with a roof rack rail. */
export function vanModel(): VoxelModel {
  const W = 9;
  const L = 18;
  const model = new VoxelModel(W, 11, L);
  model.box(1, 1, 1, W - 2, 1, L - 2, M.CarTrim);
  model.box(1, 1, 0, W - 2, 1, 0, M.CarTrim);
  model.box(1, 1, L - 1, W - 2, 1, L - 1, M.CarTrim);
  // The body: full height from the cab back, a low nose in front.
  model.box(0, 2, 1, W - 1, 4, L - 2, M.CarBody);
  model.box(1, 2, 0, W - 2, 3, 0, M.CarBody);
  model.box(1, 2, L - 1, W - 2, 4, L - 1, M.CarBody);
  lights(model, 3);
  wheels(model, [3, L - 6]);
  // Cab: windscreen and side windows, then the cargo box.
  model.box(0, 5, 3, W - 1, 8, L - 2, M.CarBody);
  model.box(1, 5, L - 1, W - 2, 8, L - 1, M.CarBody);
  model.box(1, 5, 2, W - 2, 7, 2, M.CarGlass);
  model.box(1, 8, 3, W - 2, 8, 3, M.CarBody);
  for (const x of [0, W - 1]) model.box(x, 6, 3, x, 7, 5, M.CarGlass);
  // A darker band along the box, the rear doors' window and seam.
  for (const x of [0, W - 1]) model.box(x, 5, 8, x, 5, L - 3, M.CarBodyDark);
  model.box(2, 6, L - 1, W - 3, 7, L - 1, M.CarGlass);
  model.box(4, 2, L - 1, 4, 5, L - 1, M.CarBodyDark);
  // The roof: a rim, lower in the middle.
  model.box(1, 9, 4, W - 2, 9, L - 2, M.CarBody);
  model.box(2, 9, 7, W - 3, 9, L - 3, M.CarBodyDark);
  model.box(1, 10, 7, 1, 10, L - 3, M.CarTrim);
  model.box(W - 2, 10, 7, W - 2, 10, L - 3, M.CarTrim);
  return model;
}

/** A sports car, 9 × 6 × 17: low and wedge-shaped, a small cabin set back, a rear spoiler. */
export function sportsModel(): VoxelModel {
  const W = 9;
  const L = 17;
  const model = new VoxelModel(W, 6, L);
  model.box(1, 1, 0, W - 2, 1, L - 1, M.CarTrim);
  model.box(0, 1, 1, W - 1, 2, L - 2, M.CarBody);
  model.box(1, 2, 0, W - 2, 2, 0, M.CarBody);
  model.box(1, 2, L - 1, W - 2, 2, L - 1, M.CarBody);
  lights(model, 2);
  model.box(3, 2, L - 1, W - 4, 2, L - 1, M.Taillight);
  wheels(model, [2, L - 5], 2);
  // The wedge: the body rises a layer behind the nose.
  model.box(1, 3, 4, W - 2, 3, L - 2, M.CarBody);
  model.box(0, 3, 9, W - 1, 3, L - 2, M.CarBody);
  // A racing stripe down the middle.
  model.box(4, 2, 0, 4, 2, 3, M.Checker);
  model.box(4, 3, 4, 4, 3, 6, M.Checker);
  model.box(4, 3, 13, 4, 3, L - 2, M.Checker);
  // Side intakes.
  for (const x of [0, W - 1]) model.box(x, 2, 9, x, 2, 10, M.Spoiler);
  // The cabin: a low glasshouse.
  model.box(1, 4, 7, W - 2, 4, 11, M.CarGlass);
  model.box(2, 4, 8, W - 3, 4, 10, M.CarBodyDark);
  model.box(2, 5, 8, W - 3, 5, 10, M.CarBody);
  // The spoiler on two posts.
  for (const x of [1, W - 2]) model.set(x, 4, L - 2, M.Spoiler);
  model.box(0, 5, L - 2, W - 1, 5, L - 1, M.Spoiler);
  return model;
}

/** A plain hatchback for traffic, 9 × 7 × 15. */
export function civilianModel(): VoxelModel {
  const W = 9;
  const L = 15;
  const model = new VoxelModel(W, 7, L);
  model.box(1, 1, 1, W - 2, 1, L - 2, M.CarTrim);
  model.box(1, 1, 0, W - 2, 1, 0, M.CarTrim);
  model.box(1, 1, L - 1, W - 2, 1, L - 1, M.CarTrim);
  model.box(0, 2, 1, W - 1, 3, L - 2, M.CarBody);
  model.box(1, 2, 0, W - 2, 3, 0, M.CarBody);
  model.box(1, 2, L - 1, W - 2, 3, L - 1, M.CarBody);
  lights(model, 3);
  for (const x of [0, W - 1]) model.box(x, 2, 2, x, 2, L - 3, M.CarBodyDark);
  wheels(model, [2, L - 5]);
  model.box(1, 4, 1, W - 2, 4, 3, M.CarBody);
  // The cabin runs to the tail: a hatchback.
  model.box(1, 4, 4, W - 2, 5, L - 2, M.CarGlass);
  model.box(2, 4, 5, W - 3, 5, L - 3, M.CarBodyDark);
  for (const x of [1, W - 2]) model.box(x, 4, 8, x, 5, 8, M.CarBody);
  model.box(1, 4, L - 2, W - 2, 4, L - 2, M.CarBody);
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
