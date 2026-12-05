import { meshModel, type MeshData } from '../voxel/Mesher';
import { VoxelModel } from '../voxel/VoxelModel';
import { voxelSize } from './CityWorld';
import { cityPalette, M } from './Materials';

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
  for (const x of [1, W - 2]) {
    model.set(x, 3, 0, M.Headlight);
    model.set(x, 3, L - 1, M.Taillight);
  }
  // The checker stripe along both sides.
  for (let z = 2; z < L - 2; z++) {
    for (const x of [0, W - 1]) model.set(x, 3, z, z % 2 ? M.CheckerBlack : M.Checker);
  }
  // Wheels: four tyres sticking out of the body, with a lighter hub.
  for (const z of [3, L - 5]) {
    for (const x of [0, W - 1]) {
      model.box(x, 0, z, x, 2, z + 2, M.Tire);
      model.set(x, 1, z + 1, M.Rim);
    }
    model.box(1, 0, z, W - 2, 0, z + 2, M.Tire);
  }
  // Hood, cabin, trunk.
  model.box(1, 4, 1, W - 2, 4, 4, M.CarBody);
  model.box(1, 4, 12, W - 2, 4, L - 2, M.CarBody);
  model.box(1, 4, 5, W - 2, 5, 11, M.CarGlass);
  model.box(2, 4, 6, W - 3, 5, 10, M.CarBodyDark);
  for (const z of [8]) for (const x of [1, W - 2]) model.box(x, 4, z, x, 5, z, M.CarBody);
  model.box(1, 6, 6, W - 2, 6, 11, M.CarBody);
  // The roof sign.
  model.box(3, 7, 8, W - 4, 7, 9, M.TaxiSign);
  return model;
}

const cache = new Map<number, MeshData>();

/** The taxi meshed in one body colour, centred on its footprint with its wheels at y = 0. */
export function taxiMesh(body: number): MeshData {
  const cached = cache.get(body);
  if (cached) return cached;
  const model = taxiModel();
  const mesh = meshModel(model, { palette: cityPalette(body), voxelSize, skipBottom: true });
  const cx = (model.sx * voxelSize) / 2;
  const cz = (model.sz * voxelSize) / 2;
  for (let i = 0; i < mesh.positions.length; i += 3) {
    mesh.positions[i] -= cx;
    mesh.positions[i + 2] -= cz;
  }
  cache.set(body, mesh);
  return mesh;
}
