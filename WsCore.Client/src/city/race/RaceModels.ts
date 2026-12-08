import { meshModel, type MeshData } from '../../voxel/Mesher';
import { VoxelModel, voxelSize } from '../../voxel/VoxelModel';
import { cityPalette, M } from '../world/Materials';

/** The bonus kinds of Race.json: 0 ammo, 1 repair, 2 nitro, 3 shield. */
export type PickupKind = 0 | 1 | 2 | 3;

/** Each pickup's accent colour, for the minimap and the HUD. */
export const pickupColors: Record<PickupKind, number> = {
  0: 0xe2b232,
  1: 0xff4a4a,
  2: 0x3aa8ff,
  3: 0x38f0ff,
};

const palette = cityPalette();

/** Moves a mesh so that (x, z) is centred and y starts at 0 (`middle`: y centred too). */
function centred(model: VoxelModel, middle = false): MeshData {
  const mesh = meshModel(model, { palette, voxelSize });
  const cx = (model.sx * voxelSize) / 2;
  const cy = middle ? (model.sy * voxelSize) / 2 : 0;
  const cz = (model.sz * voxelSize) / 2;
  for (let i = 0; i < mesh.positions.length; i += 3) {
    mesh.positions[i] -= cx;
    mesh.positions[i + 1] -= cy;
    mesh.positions[i + 2] -= cz;
  }
  return mesh;
}

/** An olive ammo crate with a yellow stencilled band and rope handles. */
function ammoModel(): VoxelModel {
  const model = new VoxelModel(6, 5, 6);
  model.box(0, 0, 0, 5, 4, 5, (x, y, z) => {
    const edge = (x === 0 || x === 5) && (z === 0 || z === 5);
    if (edge || y === 0) return M.OliveDark;
    if (y === 4) return (x + z) % 4 === 0 ? M.OliveDark : M.Olive;
    return y === 2 ? M.SignYellow : M.Olive;
  });
  // Rounds sticking out of the open lid.
  for (const [x, z] of [
    [2, 2],
    [3, 3],
    [2, 3],
  ])
    model.set(x, 5 - 1, z, M.NeonAmber);
  return model;
}

/** A white first-aid box with a red cross on every side and on top. */
function repairModel(): VoxelModel {
  const model = new VoxelModel(6, 6, 6);
  model.box(0, 0, 0, 5, 5, 5, (x, y, z) => {
    const cross = (a: number, b: number) =>
      (a >= 2 && a <= 3 && b >= 1 && b <= 4) || (b >= 2 && b <= 3 && a >= 1 && a <= 4);
    if (y === 5) return cross(x, z) ? M.WarningLight : M.Checker;
    if ((z === 0 || z === 5) && cross(x, y)) return M.WarningLight;
    if ((x === 0 || x === 5) && cross(z, y)) return M.WarningLight;
    return y === 0 ? M.StripeWhite : M.Checker;
  });
  return model;
}

/** A blue nitro canister standing up, a glowing band round it, a valve on top. */
function nitroModel(): VoxelModel {
  const model = new VoxelModel(5, 7, 5);
  for (let y = 0; y < 6; y++)
    for (let z = 0; z < 5; z++)
      for (let x = 0; x < 5; x++) {
        const r = (x - 2) ** 2 + (z - 2) ** 2;
        if (r > (y === 5 ? 2 : 5)) continue;
        model.set(x, y, z, y === 3 ? M.NeonCyan : y === 0 || y === 5 ? M.CanisterDark : M.Canister);
      }
  model.set(2, 6, 2, M.Metal);
  return model;
}

/** A shield emitter: a hexagonal plate on a stub, glowing cyan, a ring above it. */
function shieldModel(): VoxelModel {
  const model = new VoxelModel(7, 6, 7);
  for (let z = 0; z < 7; z++)
    for (let x = 0; x < 7; x++) {
      // A hexagon: the corners cut.
      const dx = Math.abs(x - 3);
      const dz = Math.abs(z - 3);
      if (dx + dz > 4) continue;
      model.set(x, 0, z, dx + dz === 4 || dx === 3 || dz === 3 ? M.MetalDark : M.Metal);
      model.set(x, 1, z, dx + dz >= 3 ? M.NeonCyan : M.MetalDark);
    }
  model.box(3, 2, 3, 3, 3, 3, M.Metal);
  for (let z = 0; z < 7; z++)
    for (let x = 0; x < 7; x++) {
      const r = Math.hypot(x - 3, z - 3);
      if (r > 2.2 && r < 3.3) model.set(x, 5, z, M.NeonCyan);
    }
  model.set(3, 4, 3, M.GlassLitCold);
  return model;
}

const pickupCache = new Map<PickupKind, MeshData>();

/** A pickup (~1.5 units), centred on the middle of its bottom. */
export function pickupMesh(kind: PickupKind): MeshData {
  let mesh = pickupCache.get(kind);
  if (!mesh) {
    const make = [ammoModel, repairModel, nitroModel, shieldModel][kind];
    mesh = centred(make());
    pickupCache.set(kind, mesh);
  }
  return mesh;
}

/** A mine: a flat steel disc with hazard paint, a light on top that glows red when armed. */
export function mineModel(armed: boolean): VoxelModel {
  const model = new VoxelModel(5, 2, 5);
  for (let z = 0; z < 5; z++)
    for (let x = 0; x < 5; x++) {
      const r = (x - 2) ** 2 + (z - 2) ** 2;
      if (r > 5) continue;
      model.set(x, 0, z, r > 3 ? ((x + z) % 2 ? M.Hazard : M.HazardBlack) : M.MetalDark);
    }
  model.set(2, 1, 2, armed ? M.WarningLight : M.LampDead);
  return model;
}

const mines = new Map<boolean, MeshData>();

/** A mine (~1.25 across), centred on the middle of its bottom. */
export function mineMesh(armed: boolean): MeshData {
  let mesh = mines.get(armed);
  if (!mesh) {
    mesh = centred(mineModel(armed));
    mines.set(armed, mesh);
  }
  return mesh;
}

/** A rocket along −z (forward): red nose, steel body, fins, a glowing exhaust at the back. */
export function rocketModel(): VoxelModel {
  const model = new VoxelModel(2, 2, 7);
  model.box(0, 0, 0, 1, 1, 6, (_, __, z) =>
    z === 0 ? M.StripeRed : z === 6 ? M.NeonAmber : z === 5 ? M.MetalDark : M.Metal
  );
  return model;
}

let rocket: MeshData | null = null;

/** A rocket (0.5 × 0.5 × 1.75), forward = −z, centred on its middle. */
export function rocketMesh(): MeshData {
  rocket ??= centred(rocketModel(), true);
  return rocket;
}

let bullet: MeshData | null = null;

/** A tracer (0.25 × 0.25 × 1), forward = −z, centred on its middle; self-lit. */
export function bulletMesh(): MeshData {
  if (!bullet) {
    const model = new VoxelModel(1, 1, 4);
    model.box(0, 0, 0, 0, 0, 3, (_, __, z) => (z === 0 ? M.Headlight : M.NeonAmber));
    bullet = centred(model, true);
  }
  return bullet;
}
