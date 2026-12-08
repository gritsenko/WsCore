import { WalkerState } from '../net/Wire';
import { meshModel, type MeshData, type Palette } from '../../voxel/Mesher';
import { VoxelModel } from '../../voxel/VoxelModel';
import { voxelSize } from './CityWorld';
import { material } from './Materials';

/** A pedestrian's voxels. */
enum P {
  Skin = 1,
  Hair,
  Shirt,
  Trousers,
  Shoes,
  Count,
}

/** How a pedestrian is posed; walking alternates two frames. */
export enum WalkerPose {
  Stand,
  StepLeft,
  StepRight,
  Down,
  Hail,
}

interface Look {
  skin: number;
  hair: number;
  shirt: number;
  trousers: number;
  /** Long hair comes down the back of the head. */
  long?: boolean;
}

/** Clothes by `CityWalker.look` (taken modulo). */
export const walkerLooks: readonly Look[] = [
  // Coats and hoods in the dusk's colours, a bright one now and then.
  { skin: 0xd8a888, hair: 0x2a201a, shirt: 0x3a3634, trousers: 0x23252b },
  { skin: 0xb07c58, hair: 0x15120f, shirt: 0x5a2f3a, trousers: 0x26282e },
  { skin: 0xe8c0a0, hair: 0xb8c4c8, shirt: 0x2e4a52, trousers: 0x3a342e, long: true },
  { skin: 0x8a5a3c, hair: 0x18120f, shirt: 0x6a5a3a, trousers: 0x2c3330 },
  { skin: 0xd8a888, hair: 0xff3d9a, shirt: 0x24242a, trousers: 0x1c1d22, long: true },
  { skin: 0xc89878, hair: 0x6a6a68, shirt: 0x7a3a26, trousers: 0x34302c },
];

const lookOf = (look: number): number => {
  const count = walkerLooks.length;
  return (((look | 0) % count) + count) % count;
};

/** The pose for a pedestrian's state; `phase` (any number growing with time) picks the step. */
export function walkerPose(state: WalkerState, phase: number): WalkerPose {
  if (state === WalkerState.KnockedDown) return WalkerPose.Down;
  if (state === WalkerState.WaitingForTaxi) return WalkerPose.Hail;
  if (state === WalkerState.Walking)
    return Math.floor(phase) & 1 ? WalkerPose.StepLeft : WalkerPose.StepRight;
  return WalkerPose.Stand;
}

/** Only four ways to face, so a turning pedestrian's few pixels don't shimmer. */
export function walkerFacing(heading: number): number {
  return Math.round(heading / (Math.PI / 2)) * (Math.PI / 2);
}

const W = 5;
const H = 8;
const D = 4;

/**
 * A pedestrian: the body is 3 × 7 × 2 voxels in the middle of a 5 × 8 × 4 box (room for a
 * stride and a raised arm), facing -z like a car with heading 0.
 */
export function walkerModel(lookIndex: number, pose: WalkerPose): VoxelModel {
  const look = walkerLooks[lookOf(lookIndex)];
  const model = new VoxelModel(W, H, D);
  const stride = pose === WalkerPose.StepLeft ? 1 : pose === WalkerPose.StepRight ? -1 : 0;
  // Legs: one forward, one back while walking.
  for (const [x, side] of [
    [1, 1],
    [3, -1],
  ] as const) {
    const shift = stride * side;
    model.box(x, 1, 1, x, 1, 2, P.Trousers);
    model.box(x, 0, 1 - shift, x, 0, 2 - shift, P.Trousers);
    model.set(x, 0, 1 - shift, P.Shoes);
  }
  // Torso with the hands at its lower corners.
  model.box(1, 2, 1, 3, 4, 2, P.Shirt);
  model.box(2, 2, 1, 2, 2, 2, P.Trousers);
  for (const x of [1, 3]) model.set(x, 2, 1, P.Skin);
  // Head.
  model.box(1, 5, 1, 3, 5, 2, P.Skin);
  model.box(1, 6, 1, 3, 6, 2, P.Hair);
  model.box(1, 5, 2, 3, 5, 2, look.long ? P.Hair : P.Skin);
  if (look.long) model.box(1, 4, 2, 3, 4, 2, P.Hair);
  if (pose === WalkerPose.Hail) {
    // The arm on the road's side goes up.
    model.set(3, 2, 1, P.Shirt);
    model.box(4, 4, 1, 4, 5, 1, P.Shirt);
    model.box(4, 6, 1, 4, 7, 1, P.Skin);
  }
  if (pose !== WalkerPose.Down) return model;
  // Knocked down: the same figure on its back, head towards +z.
  const lying = new VoxelModel(W, 2, H);
  for (let z = 0; z < D; z++)
    for (let y = 0; y < H; y++)
      for (let x = 0; x < W; x++) {
        const voxel = model.get(x, y, z);
        if (voxel) lying.set(x, 2 - z, y, voxel);
      }
  return lying;
}

function palette(look: Look): Palette {
  const colors: Palette[number][] = new Array(P.Count);
  colors[P.Skin] = material(look.skin, 0.02);
  colors[P.Hair] = material(look.hair, 0.04);
  colors[P.Shirt] = material(look.shirt, 0.03);
  colors[P.Trousers] = material(look.trousers, 0.03);
  colors[P.Shoes] = material(0x1c1c1f, 0.02);
  return colors;
}

const cache = new Map<number, MeshData>();

/** A pedestrian meshed, centred on its feet. One mesh per look × pose, built on first use. */
export function walkerMesh(lookIndex: number, pose: WalkerPose): MeshData {
  const index = lookOf(lookIndex);
  const key = index * 8 + pose;
  const cached = cache.get(key);
  if (cached) return cached;
  const model = walkerModel(index, pose);
  const mesh = meshModel(model, {
    palette: palette(walkerLooks[index]),
    voxelSize,
    skipBottom: true,
  });
  const cx = (model.sx * voxelSize) / 2;
  const cz = (model.sz * voxelSize) / 2;
  for (let i = 0; i < mesh.positions.length; i += 3) {
    mesh.positions[i] -= cx;
    mesh.positions[i + 2] -= cz;
  }
  cache.set(key, mesh);
  return mesh;
}
