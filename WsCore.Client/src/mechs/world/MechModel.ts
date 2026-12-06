import { hash3, VoxelModel, voxelSize } from '../../voxel/VoxelModel';
import { MechKind } from '../Rules';
import { M } from './Materials';

/** A part of a mech: its voxels and the joint it turns about (in voxels of the model). */
export interface PartDef {
  model: VoxelModel;
  pivot: readonly [number, number, number];
}

export interface LegDef {
  /** The hip joint in the hips' frame, world units. */
  at: readonly [number, number, number];
  /** Where the foot rests in the hips' frame (y = ground relative to the hips). */
  rest: readonly [number, number, number];
  upper: PartDef;
  lower: PartDef;
  /** Bipeds: a foot kept flat at the end of the lower part. */
  foot?: PartDef;
  /** 0..1: where in the walk cycle this leg is when the cycle is at 0. */
  phase: number;
}

/**
 * How a mech is built and walks. Models face −z (heading 0). Bipeds bend their legs in the
 * forward plane; a spider's legs reach out sideways, knees up.
 */
export interface MechDesign {
  kind: MechKind;
  /** Hips above the ground, world units. */
  hipHeight: number;
  pelvis: PartDef;
  torso: PartDef;
  /** The torso's joint above the hips. */
  torsoY: number;
  /** Guns on the torso (they kick back when firing), in the torso's frame. */
  guns: { part: PartDef; at: readonly [number, number, number] }[];
  /** Muzzles in the torso's frame: where shots and flashes start. */
  muzzles: readonly (readonly [number, number, number])[];
  legs: LegDef[];
  spider: boolean;
  /** Knees backwards (a bird's legs). */
  kneesBack: boolean;
  upperLength: number;
  lowerLength: number;
  /** Distance a foot travels per step, at full speed. */
  stride: number;
  lift: number;
  bob: number;
  /** Height of the name tag and the hp bar above the ground. */
  tagHeight: number;
}

const v = voxelSize;

/** Fills a box, leaving out voxels on its edges (2+ faces) — a chamfered block. */
function bevel(
  model: VoxelModel,
  x0: number,
  y0: number,
  z0: number,
  x1: number,
  y1: number,
  z1: number,
  material: number | ((x: number, y: number, z: number) => number),
  edges: { top?: boolean; bottom?: boolean; sides?: boolean } = { top: true, sides: true }
): void {
  model.box(x0, y0, z0, x1, y1, z1, (x, y, z) => {
    const ex = x === x0 || x === x1;
    const ey = (y === y1 && !!edges.top) || (y === y0 && !!edges.bottom);
    const ez = z === z0 || z === z1;
    const edge = edges.sides ? Number(ex) + Number(ey) + Number(ez) >= 2 : ey && (ex || ez);
    if (edge) return model.get(x, y, z);
    return typeof material === 'number' ? material : material(x, y, z);
  });
}

/** A limb segment hanging down from its joint (bipeds): w × len × d voxels. */
function hanging(
  w: number,
  len: number,
  d: number,
  paint: (x: number, y: number, z: number) => number
): PartDef {
  const model = new VoxelModel(w, len, d);
  model.box(0, 0, 0, w - 1, len - 1, d - 1, paint);
  return { model, pivot: [w / 2, len - 0.5, d / 2] };
}

/** A limb segment reaching along +x from its joint (spiders): len × h × d voxels. */
function reaching(
  len: number,
  h: number,
  d: number,
  paint: (x: number, y: number, z: number) => number
): PartDef {
  const model = new VoxelModel(len, h, d);
  model.box(0, 0, 0, len - 1, h - 1, d - 1, paint);
  return { model, pivot: [0.5, h / 2, d / 2] };
}

// ---- «Оса»: light, quick, bird legs, twin guns ----------------------------------------------

function wasp(): MechDesign {
  const upper = 5;
  const lower = 6;
  const pelvis = new VoxelModel(6, 2, 4);
  pelvis.box(0, 0, 0, 5, 1, 3, (x, y) => (y === 0 ? M.FrameDark : M.Frame));
  pelvis.box(2, 0, 0, 3, 1, 0, M.Joint);

  // A rounded pod with a visor across the front and a fin on the back.
  const torso = new VoxelModel(8, 6, 9);
  bevel(torso, 0, 0, 1, 7, 4, 8, (x, y, z) =>
    y === 0
      ? M.PaintDark
      : z <= 2 && y >= 2 && y <= 3
        ? M.Visor
        : y === 4 && x % 3 === 0
          ? M.PaintLight
          : M.Paint
  );
  bevel(torso, 1, 0, 0, 6, 3, 1, (_x, y) => (y >= 2 ? M.Visor : M.PaintDark));
  torso.box(3, 5, 5, 4, 5, 8, M.PaintDark);
  torso.box(1, 1, 7, 6, 2, 8, M.Frame);
  torso.set(1, 5, 7, M.Accent);
  torso.set(6, 5, 7, M.Lamp);

  const gun = new VoxelModel(2, 2, 9);
  gun.box(0, 0, 3, 1, 1, 8, M.Frame);
  gun.box(0, 0, 0, 1, 1, 2, M.Barrel);
  gun.set(0, 1, 0, M.BarrelDark);
  gun.set(1, 0, 0, M.BarrelDark);
  gun.box(0, 1, 6, 1, 1, 7, M.Accent);
  const gunPart: PartDef = { model: gun, pivot: [1, 1, 5] };

  const thigh = hanging(2, upper, 2, (_x, y) => (y >= upper - 2 ? M.Paint : M.Frame));
  const shin = hanging(2, lower, 2, (_x, y, z) => (z === 0 && y >= 2 ? M.PaintDark : M.Frame));
  const foot = new VoxelModel(3, 1, 5);
  foot.box(0, 0, 0, 2, 0, 4, (x, _y, z) =>
    z === 0 && x !== 1 ? 0 : z <= 1 ? M.Joint : M.FrameDark
  );
  const footPart: PartDef = { model: foot, pivot: [1.5, 0.5, 3] };

  const hip = 2.3;
  return {
    kind: MechKind.Wasp,
    hipHeight: hip,
    pelvis: { model: pelvis, pivot: [3, 1, 2] },
    torso: { model: torso, pivot: [4, 0, 4.5] },
    torsoY: 0.25,
    guns: [
      { part: gunPart, at: [-1.25, 0.55, -0.3] },
      { part: gunPart, at: [1.25, 0.55, -0.3] },
    ],
    muzzles: [
      [-1.25, 0.55, -1.6],
      [1.25, 0.55, -1.6],
    ],
    legs: [-0.85, 0.85].map((x, i) => ({
      at: [x, -0.1, 0] as const,
      rest: [x * 1.05, -hip + 0.25, 0] as const,
      upper: thigh,
      lower: shin,
      foot: footPart,
      phase: i * 0.5,
    })),
    spider: false,
    kneesBack: true,
    upperLength: upper * v,
    lowerLength: lower * v,
    stride: 1.5,
    lift: 0.45,
    bob: 0.14,
    tagHeight: 4.2,
  };
}

// ---- «Страж»: medium, broad shoulders, plasma cannon, a dome emitter --------------------------

function guard(): MechDesign {
  const upper = 6;
  const lower = 6;
  const pelvis = new VoxelModel(8, 3, 5);
  bevel(pelvis, 0, 0, 0, 7, 2, 4, (_x, y) => (y === 2 ? M.PaintDark : M.Frame));
  pelvis.box(3, 0, 0, 4, 1, 0, M.Accent);

  const torso = new VoxelModel(13, 8, 9);
  // Chest.
  bevel(torso, 2, 0, 0, 10, 6, 8, (x, y, z) => {
    if (z === 0 && y >= 3 && y <= 4 && x >= 4 && x <= 8) return M.Visor;
    if (y === 0) return M.PaintDark;
    if (z === 0 && y === 1) return x % 2 ? M.Accent : M.PaintDark;
    return y === 6 ? M.PaintLight : M.Paint;
  });
  // Shoulder plates.
  bevel(torso, 0, 3, 1, 2, 7, 7, (_x, y) => (y === 7 ? M.PaintLight : M.PaintDark));
  bevel(torso, 10, 3, 1, 12, 7, 7, (_x, y) => (y === 7 ? M.PaintLight : M.PaintDark));
  // The dome emitter on the left shoulder: a ring around a glowing core.
  torso.box(0, 7, 3, 2, 7, 5, M.Frame);
  torso.set(1, 7, 4, M.Plasma);
  // Back pack with vents.
  torso.box(4, 1, 7, 8, 5, 8, (x, y) => (y % 2 === 0 && x > 4 && x < 8 ? M.FrameDark : M.Frame));
  torso.set(9, 7, 6, M.Lamp);

  // The plasma cannon on the right arm.
  const cannon = new VoxelModel(3, 3, 12);
  cannon.box(0, 0, 4, 2, 2, 11, (x, y, z) =>
    z % 3 === 0 && (x === 1 || y === 1) ? M.Plasma : M.Frame
  );
  cannon.box(0, 0, 0, 2, 2, 3, M.Barrel);
  cannon.set(1, 1, 0, M.Plasma);
  cannon.box(0, 2, 8, 2, 2, 11, M.Paint);
  const cannonPart: PartDef = { model: cannon, pivot: [1.5, 1.5, 7] };

  const thigh = hanging(3, upper, 3, (_x, y, z) => (z === 0 && y >= 1 ? M.Paint : M.Frame));
  const shin = hanging(3, lower, 3, (x, y, z) =>
    z === 0 && y >= 1 ? (y === lower - 1 && x === 1 ? M.Accent : M.PaintDark) : M.Frame
  );
  const foot = new VoxelModel(4, 2, 6);
  foot.box(0, 0, 0, 3, 0, 5, M.FrameDark);
  foot.box(0, 1, 1, 3, 1, 4, M.Frame);
  foot.box(0, 0, 0, 3, 0, 0, M.Joint);
  const footPart: PartDef = { model: foot, pivot: [2, 1.5, 3] };

  const hip = 2.75;
  return {
    kind: MechKind.Guard,
    hipHeight: hip,
    pelvis: { model: pelvis, pivot: [4, 1.5, 2.5] },
    torso: { model: torso, pivot: [6.5, 0, 4.5] },
    torsoY: 0.3,
    guns: [{ part: cannonPart, at: [1.95, 0.9, -0.5] }],
    muzzles: [[1.95, 0.9, -2.3]],
    legs: [-1.05, 1.05].map((x, i) => ({
      at: [x, -0.2, 0] as const,
      rest: [x, -hip + 0.375, 0] as const,
      upper: thigh,
      lower: shin,
      foot: footPart,
      phase: i * 0.5,
    })),
    spider: false,
    kneesBack: false,
    upperLength: upper * v,
    lowerLength: lower * v,
    stride: 1.25,
    lift: 0.4,
    bob: 0.12,
    tagHeight: 5,
  };
}

// ---- «Молот»: heavy four-legged walker with rocket pods ---------------------------------------

function hammer(): MechDesign {
  const upper = 7;
  const lower = 9;
  // The hull: a low armoured body, legs at its corners.
  const hull = new VoxelModel(12, 5, 12);
  bevel(
    hull,
    0,
    0,
    0,
    11,
    4,
    11,
    (x, y, z) => {
      if (y === 0) return M.FrameDark;
      if (y === 4) return (x + z) % 5 === 0 ? M.PaintLight : M.Paint;
      if (y === 1) return M.Frame;
      return (x === 0 || x === 11) && z % 4 === 1 ? M.Accent : M.PaintDark;
    },
    { top: true, bottom: true, sides: true }
  );
  // Hip housings at the corners.
  for (const [x, z] of [
    [0, 0],
    [10, 0],
    [0, 10],
    [10, 10],
  ])
    hull.box(x, 1, z, x + 1, 3, z + 1, M.Joint);

  // The turret: a sensor head between two rocket pods.
  const turret = new VoxelModel(14, 7, 9);
  bevel(turret, 4, 0, 1, 9, 4, 8, (x, y, z) =>
    z === 1 && y >= 2 && y <= 3 && x >= 5 && x <= 8 ? M.Visor : y === 0 ? M.Frame : M.Paint
  );
  turret.box(5, 5, 4, 8, 5, 7, M.PaintDark);
  turret.set(6, 6, 6, M.Lamp);
  const pod = (x0: number) => {
    bevel(
      turret,
      x0,
      1,
      0,
      x0 + 3,
      5,
      7,
      (x, y, z) => {
        if (z === 0) return (x - x0) % 2 === 0 && y % 2 === 0 ? M.Tube : M.Frame;
        if (y === 5) return M.PaintLight;
        return z === 7 ? M.Frame : (y + z) % 6 === 0 ? M.Accent : M.PaintDark;
      },
      { top: true, sides: true }
    );
  };
  pod(0);
  pod(10);

  const upperPart = reaching(upper, 2, 2, (x, y) => (y === 1 && x > 1 ? M.Paint : M.Frame));
  const lowerPart = reaching(lower, 2, 2, (x, y) =>
    x >= lower - 2 ? M.FrameDark : y === 1 && x < 4 ? M.PaintDark : M.Frame
  );

  const hip = 1.85;
  const corner = 1.25;
  const reach = 3.05;
  return {
    kind: MechKind.Hammer,
    hipHeight: hip,
    pelvis: { model: hull, pivot: [6, 2.5, 6] },
    torso: { model: turret, pivot: [7, 0, 4.5] },
    torsoY: 0.65,
    guns: [],
    muzzles: [
      [-1.25, 1.2, -1.2],
      [1.25, 1.2, -1.2],
      [-1.0, 0.75, -1.2],
      [1.0, 0.75, -1.2],
    ],
    legs: [
      [-1, -1, 0],
      [1, -1, 0.5],
      [-1, 1, 0.5],
      [1, 1, 0],
    ].map(([sx, sz, phase]) => ({
      at: [sx * corner, 0, sz * corner] as const,
      rest: [sx * reach, -hip, sz * reach] as const,
      upper: upperPart,
      lower: lowerPart,
      phase,
    })),
    spider: true,
    kneesBack: false,
    upperLength: (upper - 1) * v,
    lowerLength: (lower - 0.5) * v,
    stride: 1.2,
    lift: 0.5,
    bob: 0.06,
    tagHeight: 4.6,
  };
}

const designs = [wasp(), guard(), hammer()];

export const mechDesign = (kind: number): MechDesign => designs[kind] ?? designs[0];

/** A broken-down heap where a mech blew up: plates, a leg, scorched bits. */
export function wreckModel(kind: number): PartDef {
  const model = new VoxelModel(14, 4, 14);
  const seed = kind * 17;
  for (let n = 0; n < 26; n++) {
    const x = 2 + Math.floor(hash3(n, seed, 1) * 10);
    const z = 2 + Math.floor(hash3(n, seed, 2) * 10);
    const h = Math.floor(hash3(n, seed, 3) * 3);
    const material = [M.FrameDark, M.PaintDark, M.Frame, M.FrameDark, M.Rust][n % 5];
    model.box(x, 0, z, x + (n % 3 === 0 ? 2 : 1), h, z + (n % 4 === 0 ? 1 : 0), material);
  }
  return { model, pivot: [7, 0, 7] };
}
