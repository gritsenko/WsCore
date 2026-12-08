import type { Palette, VoxelMaterial } from '../../voxel/Mesher';

/** Material ids of the city's voxels. 0 is empty. */
export enum M {
  Asphalt = 1,
  AsphaltPatch,
  LineWhite,
  LineYellow,
  Curb,
  Paving,
  PavingDark,
  /** Inside the blocks: gravel and packed dirt, no grass in this city. */
  Gravel,
  GravelDark,
  /** Bits of rubbish on the gravel. */
  Debris,
  /** A rusty scrap on the gravel. */
  Scrap,
  Dirt,
  Concrete,
  ConcreteDark,
  BrickRed,
  BrickDark,
  Plaster,
  PlasterDark,
  Panel,
  PanelDark,
  Sheet,
  SheetDark,
  Glass,
  GlassLit,
  Frame,
  Roof,
  Parapet,
  Metal,
  MetalDark,
  Rust,
  StripeRed,
  StripeWhite,
  Door,
  DoorDark,
  SignYellow,
  SignBlack,
  Lamp,
  Trunk,
  /** A planter's concrete and its soil. */
  Planter,
  PlanterSoil,
  /** A withered leaf left on a dead tree. */
  LeafDead,
  ContainerRed,
  ContainerBlue,
  ContainerGreen,
  ContainerOrange,
  Barrier,
  BarrierStripe,
  Checker,
  // Car parts. Body is filled in per car.
  CarBody,
  CarBodyDark,
  CarGlass,
  Tire,
  Rim,
  CarTrim,
  Headlight,
  Taillight,
  TaxiSign,
  CheckerBlack,
  // Damage: scorched paint, cracked glass, a dead lamp.
  CarScorch,
  CarGlassCracked,
  LampDead,
  Spoiler,
  /** The garage pad's marking on the asphalt. */
  LineGarage,
  // ---- the dusk city: wet streets, neon, light ------------------------------------------
  /** Standing water: the smoggy sky in it. */
  Puddle,
  /** Asphalt and paving under a street lamp's light. */
  AsphaltLit,
  PavingLit,
  /** A storm drain or a manhole's grate. */
  Grate,
  /** A cold-lit window (screens, strip lights) beside the warm ones. */
  GlassLitCold,
  NeonPink,
  NeonCyan,
  NeonAmber,
  NeonGreen,
  /** Hazard stripes. */
  Hazard,
  HazardBlack,
  /** Shop windows at street level, lit from inside. */
  Shopfront,
  /** A red warning light on a roof or a chimney. */
  WarningLight,
  /** Tinted car glass with a cold neon edge (the cars' light strips). */
  CarLightStrip,
  // ---- the stadium and the race -----------------------------------------------------------
  /** Rubber laid on the asphalt by sliding tyres. */
  TyreMark,
  /** The stadium's pitch: tired, smog-dusted grass. */
  Turf,
  TurfDark,
  /** Plastic seats in the stands. */
  SeatRed,
  SeatBlue,
  SeatYellow,
  /** The crowd's clothes, and faces. */
  CrowdRed,
  CrowdBlue,
  CrowdYellow,
  CrowdGreen,
  CrowdWhite,
  CrowdViolet,
  Skin,
  SkinDark,
  /** A floodlight's lamp: cold white. */
  Floodlight,
  /** Army-surplus olive (the ammo crate). */
  Olive,
  OliveDark,
  /** The nitro canister's blue paint. */
  Canister,
  CanisterDark,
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

/**
 * Smoggy dusk, kept readable: warm mid tones — dusty pink pavements, brick, sand-coloured
 * yards — against dark grey roads with yellow-and-black hazard paint; windows and neon glow.
 */
const colors: Partial<Record<M, VoxelMaterial>> = {
  [M.Asphalt]: material(0x45434a, 0.08),
  [M.AsphaltPatch]: material(0x403e45, 0.08),
  [M.LineWhite]: material(0xd8d2c6, 0.05),
  [M.LineYellow]: material(0xe2b232, 0.04),
  [M.Curb]: material(0xb39c8c, 0.05),
  [M.Paving]: material(0xa08070, 0.06),
  [M.PavingDark]: material(0x8e6f60, 0.06),
  [M.Gravel]: material(0x8e7462, 0.1),
  [M.GravelDark]: material(0x7c6454, 0.1),
  [M.Debris]: material(0xa48e7c, 0.1),
  [M.Scrap]: material(0x7a4a32, 0.1),
  [M.Dirt]: material(0x6e5646, 0.1),
  [M.Concrete]: material(0x9a8a80, 0.06),
  [M.ConcreteDark]: material(0x7a6c64, 0.06),
  [M.BrickRed]: material(0xa65c46, 0.08),
  [M.BrickDark]: material(0x864634, 0.08),
  [M.Plaster]: material(0xb4a08c, 0.05),
  [M.PlasterDark]: material(0x948270, 0.05),
  [M.Panel]: material(0x5c5c64, 0.05),
  [M.PanelDark]: material(0x404048, 0.05),
  [M.Sheet]: material(0x4a5250, 0.04),
  [M.SheetDark]: material(0x383f3e, 0.04),
  [M.Glass]: material(0x1e232c, 0.03),
  [M.GlassLit]: material(0xffe2b0, 0.05, 0.85),
  [M.Frame]: material(0xa0968c, 0.03),
  [M.Roof]: material(0x4e484c, 0.07),
  [M.Parapet]: material(0x706664, 0.05),
  [M.Metal]: material(0x8c9094, 0.05),
  [M.MetalDark]: material(0x484b50, 0.05),
  [M.Rust]: material(0x8e4a2a, 0.1),
  [M.StripeRed]: material(0x8e2a22, 0.04),
  [M.StripeWhite]: material(0x9c958a, 0.04),
  [M.Door]: material(0x6a6e6a, 0.03),
  [M.DoorDark]: material(0x50544f, 0.03),
  [M.SignYellow]: material(0xffc23a, 0.02, 0.9),
  [M.SignBlack]: material(0x16171a, 0.02),
  [M.Lamp]: material(0xffb24e, 0, 1),
  [M.Trunk]: material(0x4a3a30, 0.1),
  [M.Planter]: material(0x8a7c74, 0.06),
  [M.PlanterSoil]: material(0x3e3028, 0.1),
  [M.LeafDead]: material(0x7a6a3c, 0.12),
  [M.ContainerRed]: material(0x94402e, 0.05),
  [M.ContainerBlue]: material(0x34587a, 0.05),
  [M.ContainerGreen]: material(0x46664e, 0.05),
  [M.ContainerOrange]: material(0xb86a2e, 0.05),
  [M.Barrier]: material(0x5a5450, 0.05),
  [M.BarrierStripe]: material(0xc9962c, 0.04),
  [M.Checker]: material(0xf1ede4, 0.02),
  [M.CarGlass]: material(0x1e2a33, 0.02),
  [M.Tire]: material(0x18181a, 0.03),
  [M.Rim]: material(0x7d8288, 0.02),
  [M.CarTrim]: material(0x2c2e31, 0.02),
  [M.Headlight]: material(0xfff0c8, 0, 1),
  [M.Taillight]: material(0xff2a3c, 0, 0.9),
  [M.TaxiSign]: material(0xffd060, 0, 0.9),
  [M.CheckerBlack]: material(0x1a1b1e, 0.02),
  [M.CarScorch]: material(0x221f1e, 0.08),
  [M.CarGlassCracked]: material(0x6f8088, 0.1),
  [M.LampDead]: material(0x3e3a36, 0.03),
  [M.Spoiler]: material(0x1e2023, 0.02),
  [M.LineGarage]: material(0x3fd8ff, 0.04, 0.55),
  [M.Puddle]: material(0x58606e, 0.04, 0.12),
  [M.AsphaltLit]: material(0x5e5652, 0.08),
  [M.PavingLit]: material(0xbc9c84, 0.06),
  [M.Grate]: material(0x262428, 0.04),
  [M.GlassLitCold]: material(0xc8f0ff, 0.05, 0.8),
  [M.NeonPink]: material(0xff3d9a, 0, 1),
  [M.NeonCyan]: material(0x38f0ff, 0, 1),
  [M.NeonAmber]: material(0xffa82e, 0, 1),
  [M.NeonGreen]: material(0x7dff6a, 0, 1),
  [M.Hazard]: material(0xe2b030, 0.04),
  [M.HazardBlack]: material(0x1e1d1c, 0.03),
  [M.Shopfront]: material(0xe8c890, 0.06, 0.7),
  [M.WarningLight]: material(0xff3020, 0, 1),
  [M.CarLightStrip]: material(0x45e8ff, 0, 1),
  [M.TyreMark]: material(0x2e2c31, 0.06),
  [M.Turf]: material(0x6a7a44, 0.1),
  [M.TurfDark]: material(0x5a6a3a, 0.1),
  [M.SeatRed]: material(0xa04434, 0.05),
  [M.SeatBlue]: material(0x3e5e86, 0.05),
  [M.SeatYellow]: material(0xc49a3a, 0.05),
  [M.CrowdRed]: material(0xd0503e, 0.1),
  [M.CrowdBlue]: material(0x4a86c0, 0.1),
  [M.CrowdYellow]: material(0xe8c050, 0.1),
  [M.CrowdGreen]: material(0x62a86a, 0.1),
  [M.CrowdWhite]: material(0xe6ded0, 0.08),
  [M.CrowdViolet]: material(0x8a5ab0, 0.1),
  [M.Skin]: material(0xd8a27e, 0.08),
  [M.SkinDark]: material(0x94623e, 0.08),
  [M.Floodlight]: material(0xf4f8ff, 0, 1),
  [M.Olive]: material(0x66703c, 0.06),
  [M.OliveDark]: material(0x4c5430, 0.06),
  [M.Canister]: material(0x3466c0, 0.04),
  [M.CanisterDark]: material(0x24488c, 0.04),
};

export function cityPalette(body = 0xf2b632): Palette {
  const palette: (VoxelMaterial | undefined)[] = new Array(M.Count);
  for (const [id, value] of Object.entries(colors)) palette[Number(id)] = value;
  palette[M.CarBody] = material(body, 0.02);
  const dark = (shift: number) => Math.round(((body >> shift) & 255) * 0.72) << shift;
  palette[M.CarBodyDark] = material(dark(16) | dark(8) | dark(0), 0.02);
  return palette;
}
