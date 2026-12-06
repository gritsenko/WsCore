import type { Palette, VoxelMaterial } from '../../voxel/Mesher';

/** Material ids of the arena's and the mechs' voxels. 0 is empty. */
export enum M {
  Sand = 1,
  SandLight,
  SandDark,
  SandPlate,
  SandPlateEdge,
  Pebble,
  Crack,
  RockA,
  RockB,
  RockC,
  RockDark,
  RockTop,
  RockTopDark,
  Concrete,
  ConcreteDark,
  ConcreteLight,
  Panel,
  PanelDark,
  Trim,
  Window,
  WindowLit,
  Roof,
  Metal,
  MetalDark,
  Rust,
  Hazard,
  HazardDark,
  CrateWood,
  CrateWoodDark,
  CrateMetal,
  Trunk,
  TrunkDark,
  LeafOrange,
  LeafRed,
  LeafYellow,
  PadRing,
  PadLight,
  KitCross,
  KitBase,
  Antenna,
  Beacon,
  // Mech parts. Paint is filled in per mech.
  Paint,
  PaintDark,
  PaintLight,
  Frame,
  FrameDark,
  Joint,
  Visor,
  Barrel,
  BarrelDark,
  Plasma,
  Tube,
  Accent,
  Lamp,
  Count,
}

const linear = (channel: number) => {
  const c = channel / 255;
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
};

export function material(hex: number, jitter = 0.05, emissive = 0): VoxelMaterial {
  return {
    r: linear((hex >> 16) & 255),
    g: linear((hex >> 8) & 255),
    b: linear(hex & 255),
    jitter,
    emissive,
  };
}

const colors: Partial<Record<M, VoxelMaterial>> = {
  [M.Sand]: material(0xd9a66b, 0.06),
  [M.SandLight]: material(0xe3b57c, 0.05),
  [M.SandDark]: material(0xc8925a, 0.06),
  [M.SandPlate]: material(0xc28a55, 0.05),
  [M.SandPlateEdge]: material(0xae7848, 0.05),
  [M.Pebble]: material(0xa97a52, 0.1),
  [M.Crack]: material(0xa36e43, 0.04),
  [M.RockA]: material(0xa45a3a, 0.08),
  [M.RockB]: material(0x8f4b31, 0.08),
  [M.RockC]: material(0xb76a45, 0.08),
  [M.RockDark]: material(0x6e3a27, 0.08),
  [M.RockTop]: material(0xc98a5b, 0.06),
  [M.RockTopDark]: material(0xb3794e, 0.06),
  [M.Concrete]: material(0xd8c3a5, 0.04),
  [M.ConcreteDark]: material(0xb39f84, 0.05),
  [M.ConcreteLight]: material(0xe8d8bd, 0.03),
  [M.Panel]: material(0xe2cfb2, 0.03),
  [M.PanelDark]: material(0xc4ae8f, 0.03),
  [M.Trim]: material(0x3f7fa6, 0.03),
  [M.Window]: material(0x2a3d4e, 0.03),
  [M.WindowLit]: material(0x8fe0ff, 0.02, 0.6),
  [M.Roof]: material(0x9b8a74, 0.05),
  [M.Metal]: material(0x9aa3a8, 0.04),
  [M.MetalDark]: material(0x4b5257, 0.04),
  [M.Rust]: material(0x8f5232, 0.1),
  [M.Hazard]: material(0xe8b23a, 0.03),
  [M.HazardDark]: material(0x2a2a2c, 0.03),
  [M.CrateWood]: material(0xa0703f, 0.08),
  [M.CrateWoodDark]: material(0x7a522c, 0.08),
  [M.CrateMetal]: material(0x5d6f5e, 0.05),
  [M.Trunk]: material(0x5a3d2b, 0.08),
  [M.TrunkDark]: material(0x45301f, 0.08),
  [M.LeafOrange]: material(0xe0832e, 0.12),
  [M.LeafRed]: material(0xc4552a, 0.12),
  [M.LeafYellow]: material(0xeaa43c, 0.1),
  [M.PadRing]: material(0x5b5f63, 0.03),
  [M.PadLight]: material(0x7fe0ff, 0, 0.8),
  [M.KitCross]: material(0x5fe07a, 0, 0.7),
  [M.KitBase]: material(0x3c4246, 0.03),
  [M.Antenna]: material(0x2f6f96, 0.03),
  [M.Beacon]: material(0xff5a3c, 0, 0.9),
  [M.Frame]: material(0x4a4f57, 0.03),
  [M.FrameDark]: material(0x2e3238, 0.03),
  [M.Joint]: material(0x6c727a, 0.03),
  [M.Visor]: material(0x9ff3ff, 0, 0.85),
  [M.Barrel]: material(0x3a3e44, 0.02),
  [M.BarrelDark]: material(0x1f2226, 0.02),
  [M.Plasma]: material(0x6fe8ff, 0, 0.9),
  [M.Tube]: material(0x1b1d21, 0.02),
  [M.Accent]: material(0xf0b43c, 0.03),
  [M.Lamp]: material(0xfff2c0, 0, 0.9),
};

/** Paints of mechs: 12 for players (one each), 4 rust-grey ones for bots (MechArena.HumanColors). */
export const mechPaints = [
  0x3d8be0, 0xd8483a, 0x52b04a, 0xe0a630, 0x9a5ad8, 0x2fb8b0, 0xe06aa8, 0xe8e2d0, 0x8a9a3a,
  0xe07b2f, 0x5a6fd8, 0x9a6a4a, 0x8a8580, 0x7d7a70, 0x928070, 0x6f7478,
];
export const paintOf = (color: number): number => mechPaints[color] ?? mechPaints[0];

const shade = (hex: number, k: number) => {
  const c = (shift: number) => Math.min(255, Math.round(((hex >> shift) & 255) * k)) << shift;
  return c(16) | c(8) | c(0);
};

export function arenaPalette(paint = mechPaints[0]): Palette {
  const palette: (VoxelMaterial | undefined)[] = new Array(M.Count);
  for (const [id, value] of Object.entries(colors)) palette[Number(id)] = value;
  palette[M.Paint] = material(paint, 0.03);
  palette[M.PaintDark] = material(shade(paint, 0.68), 0.03);
  palette[M.PaintLight] = material(shade(paint, 1.22), 0.03);
  return palette;
}
