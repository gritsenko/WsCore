import { hash3, VoxelModel, voxelSize } from '../../voxel/VoxelModel';
import { M } from './Materials';

/** A building of District.json. */
export interface Building {
  x: number;
  z: number;
  width: number;
  depth: number;
  height: number;
  kind: string;
}

/**
 * A part of a building's bulk: its height and how far its walls stand in from the
 * footprint's edges (north = −z). The model is built from these, and so is the rule that
 * keeps the streets visible: a tall part stands back from the north edge.
 */
export interface Mass {
  height: number;
  north: number;
  south: number;
  west: number;
  east: number;
}

/** The bulk of a building: a megablock is a podium with a tower set back to the south. */
export function massing(building: Building): Mass[] {
  const whole = { north: 0, south: 0, west: 0, east: 0 };
  if (building.kind !== 'mega') return [{ height: building.height, ...whole }];
  return [
    { height: Math.min(7, building.height), ...whole },
    {
      height: building.height,
      north: Math.round(building.depth * 0.4),
      south: 1.5,
      west: 2,
      east: 2,
    },
  ];
}

/** A wall of a box: which side (0 = −x, 1 = +x, 2 = −z, 3 = +z). */
type Side = 0 | 1 | 2 | 3;
/** The south (+z) and west (−x) walls face the camera. */
const facesCamera = (side: Side) => side === 3 || side === 0;

interface Box {
  x0: number;
  z0: number;
  x1: number;
  z1: number;
  /** The first and the last layer of its walls. */
  y0: number;
  y1: number;
}

/** The voxel model of a building; `margin` voxels round the footprint hold what sticks out (pipes, signs). */
export const buildingMargin = 2;

export function buildingModel(building: Building, index: number): VoxelModel {
  const m = buildingMargin;
  const W = Math.round(building.width / voxelSize);
  const D = Math.round(building.depth / voxelSize);
  const H = Math.round(building.height / voxelSize);
  // Room over the roof for what stands on it: masts, chimneys, the depot's sign.
  const above = { mega: 28, stack: 18, garage: 20, stadium: 36 }[building.kind] ?? 46;
  const model = new VoxelModel(W + m * 2, H + above, D + m * 2);
  const random = (a: number, b: number, c: number) => hash3(a, b, c, index * 31 + 7);
  const boxes: Box[] = [];
  let below = 0;
  for (const mass of massing(building)) {
    const box: Box = {
      x0: m + Math.round(mass.west / voxelSize),
      x1: m + W - 1 - Math.round(mass.east / voxelSize),
      z0: m + Math.round(mass.north / voxelSize),
      z1: m + D - 1 - Math.round(mass.south / voxelSize),
      y0: below,
      y1: Math.round(mass.height / voxelSize) - 1,
    };
    boxes.push(box);
    below = box.y1 + 1;
  }
  const [base] = boxes;
  const top = boxes[boxes.length - 1];
  if (building.kind === 'stadium') {
    stadium(model, base, random);
    return model;
  }

  switch (building.kind) {
    case 'mega':
      megaBlock(model, boxes, random, index);
      break;
    case 'stack':
      stackBlock(model, base, random);
      break;
    case 'garage':
      depot(model, base);
      break;
    default:
      works(model, base, random, index);
  }

  // Every roof: a parapet ring; the top one gets the machinery.
  for (const box of boxes) roof(model, box);
  const units = building.kind === 'garage' ? 2 : 2 + (index % 3);
  const width = top.x1 - top.x0;
  const depth = top.z1 - top.z0;
  for (let u = 0; u < units; u++) {
    const ux = top.x0 + 4 + Math.floor(random(u, 1, 2) * Math.max(1, width - 16));
    const uz = top.z0 + 4 + Math.floor(random(u, 3, 4) * Math.max(1, depth - 14));
    model.box(ux, top.y1 + 1, uz, ux + 7, top.y1 + 4, uz + 5, M.Metal);
    model.box(ux + 1, top.y1 + 5, uz + 1, ux + 6, top.y1 + 5, uz + 4, M.MetalDark);
    // A fan's grille on top.
    for (let g = ux + 2; g <= ux + 5; g += 2)
      model.box(g, top.y1 + 5, uz + 1, g, top.y1 + 5, uz + 4, M.Grate);
  }
  if (building.kind === 'mega' || building.kind === 'stack') {
    mast(model, top.x0 + 3, top.y1 + 1, top.z1 - 3, building.kind === 'mega' ? 22 : 12);
  }
  if (building.kind === 'mega') dish(model, top.x1 - 8, top.y1 + 1, top.z0 + 7);
  if (building.kind === 'stack') waterTank(model, top.x1 - 9, top.y1 + 1, top.z0 + 8);
  return model;
}

/** Fills a box with a material chosen per voxel. */
function fill(model: VoxelModel, box: Box, material: (x: number, y: number, z: number) => number) {
  model.box(box.x0, box.y0, box.z0, box.x1, box.y1, box.z1, material);
}

/**
 * Cuts windows into a box's walls: `pattern` returns the material set one voxel in (the
 * outer voxel is removed, so every window is a real recess with its own shadow); `a` runs
 * along the wall, `y` up from the box's first layer.
 */
function walls(
  model: VoxelModel,
  box: Box,
  pattern: (a: number, y: number, length: number, side: Side) => number
): void {
  const W = box.x1 - box.x0 + 1;
  const D = box.z1 - box.z0 + 1;
  for (let y = box.y0; y <= box.y1; y++) {
    for (const side of [0, 1, 2, 3] as Side[]) {
      const length = side < 2 ? D : W;
      for (let a = 0; a < length; a++) {
        const [ox, oz, ix, iz] =
          side === 0
            ? [box.x0, box.z0 + a, box.x0 + 1, box.z0 + a]
            : side === 1
              ? [box.x1, box.z0 + a, box.x1 - 1, box.z0 + a]
              : side === 2
                ? [box.x0 + a, box.z0, box.x0 + a, box.z0 + 1]
                : [box.x0 + a, box.z1, box.x0 + a, box.z1 - 1];
        if (!model.get(ox, y, oz)) continue;
        const inner = pattern(a, y - box.y0, length, side);
        if (!inner) continue;
        model.set(ox, y, oz, 0);
        model.set(ix, y, iz, inner);
      }
    }
  }
}

/** A lit window or a dark one: warm lamps mostly, now and then a cold screen. */
function window(lit: number): number {
  return lit < 0.2 ? M.GlassLit : lit < 0.28 ? M.GlassLitCold : M.Glass;
}

function megaBlock(
  model: VoxelModel,
  boxes: Box[],
  random: (a: number, b: number, c: number) => number,
  index: number
): void {
  const [podium, tower] = boxes;
  // The podium: dark concrete, shops along the street with a neon sign over them.
  fill(model, podium, (x, y, z) =>
    y < 2 ? M.ConcreteDark : random(x, y, z) < 0.06 ? M.ConcreteDark : M.Concrete
  );
  walls(model, podium, (a, y, length) => {
    if (a < 3 || a > length - 4) return 0;
    if (y >= 1 && y <= 9) return a % 12 === 0 ? M.Frame : M.Shopfront;
    // Small high windows over the shops.
    if (y >= 16 && y <= 19 && a % 8 < 4) return window(random(a >> 3, 1, length));
    return 0;
  });
  // An awning over the shops and the sign above it, on the walls that face the camera.
  for (const side of [3, 0] as Side[]) {
    const length = side === 3 ? podium.x1 - podium.x0 + 1 : podium.z1 - podium.z0 + 1;
    for (let a = 2; a < length - 2; a++) {
      const [x, z] = side === 3 ? [podium.x0 + a, podium.z1 + 1] : [podium.x0 - 1, podium.z0 + a];
      model.set(x, 10, z, a % 2 ? M.Hazard : M.HazardBlack);
    }
  }
  const word = signWords[index % signWords.length];
  const color = [M.NeonPink, M.NeonCyan, M.NeonAmber, M.NeonGreen][index % 4];
  neonSign(model, word, (podium.x0 + podium.x1) >> 1, 12, podium.z1 + 1, 'z', color, 1);

  // The tower: dark steel panels, a grid of windows, a neon strip up its corner.
  fill(model, tower, (_, y) => ((y - tower.y0) % 8 === 7 ? M.PanelDark : M.Panel));
  walls(model, tower, (a, y, length) => {
    if (a < 2 || a > length - 3) return 0;
    const floor = y % 8;
    if (floor < 2 || floor > 6) return 0;
    if (a % 6 > 3) return 0;
    return window(random(a >> 2, y >> 3, length));
  });
  for (let y = tower.y0; y <= tower.y1; y++) {
    model.set(tower.x0 - 1 + 1, y, tower.z1 + 1, M.NeonPink);
    model.set(tower.x0 - 1, y, tower.z1, M.NeonPink);
  }
  // A cyan band round the top.
  for (let x = tower.x0; x <= tower.x1; x++) model.set(x, tower.y1 - 2, tower.z1 + 1, M.NeonCyan);
  for (let z = tower.z0; z <= tower.z1; z++) model.set(tower.x0 - 1, tower.y1 - 2, z, M.NeonCyan);
}

function stackBlock(
  model: VoxelModel,
  box: Box,
  random: (a: number, b: number, c: number) => number
): void {
  // A block of flats: grimy concrete, a floor every 10 layers, loggias on the camera's side.
  fill(model, box, (x, y, z) =>
    y < 3
      ? M.ConcreteDark
      : (y - 3) % 10 === 9
        ? M.PlasterDark
        : random(x, y >> 2, z) < 0.08
          ? M.PlasterDark
          : M.Plaster
  );
  walls(model, box, (a, y, length, side) => {
    if (y < 10 || a < 3 || a > length - 4) return 0;
    const floor = (y - 10) % 10;
    const column = a % 9;
    if (floor > 6 || column > 4) return 0;
    const lit = random(a >> 3, (y - 10) / 10, length * 4 + side);
    // Loggias: every other window on the walls facing the camera is a recess with a rail.
    if (facesCamera(side) && (a / 9) % 2 < 1 && floor < 3) return M.Metal;
    return window(lit);
  });
  // Doors at the bottom, a strip light over each.
  const doors = box.x1 - box.x0 > 40 ? [0.3, 0.7] : [0.5];
  for (const at of doors) {
    const cx = Math.round(box.x0 + (box.x1 - box.x0) * at);
    for (let y = 0; y < 9; y++)
      for (let dx = -3; dx <= 3; dx++) {
        model.set(cx + dx, y, box.z1, 0);
        model.set(cx + dx, y, box.z1 - 1, Math.abs(dx) === 3 ? M.Frame : M.Door);
      }
    model.box(cx - 2, 9, box.z1 + 1, cx + 2, 9, box.z1 + 1, M.GlassLitCold);
  }
  // Pipes down the west wall.
  for (let y = 0; y <= box.y1; y++) model.set(box.x0 - 1, y, box.z0 + 6, M.Rust);
}

function works(
  model: VoxelModel,
  box: Box,
  random: (a: number, b: number, c: number) => number,
  index: number
): void {
  // A works: soot-dark brick, tall dirty windows (some lit cold), pipes along its front.
  fill(model, box, (x, y, z) =>
    y < 5 ? M.ConcreteDark : random(x, y, z) < 0.14 ? M.BrickDark : M.BrickRed
  );
  const H = box.y1 - box.y0 + 1;
  walls(model, box, (a, y, length) => {
    if (y < 7 || y > H - 6) return 0;
    const column = a % 14;
    if (a < 4 || a > length - 5 || column < 4 || column > 10) return 0;
    const row = (y - 7) % 18;
    if (row > 12) return 0;
    if (column === 7 || row === 6) return M.Frame;
    return random(a >> 4, (y - 7) / 18, length) < 0.3 ? M.GlassLitCold : M.Glass;
  });
  // Doors: a roll-up gate in the middle of the south wall, hazard-striped.
  const cx = (box.x0 + box.x1) >> 1;
  for (let y = 0; y < 14; y++)
    for (let dx = -8; dx <= 8; dx++) {
      model.set(
        cx + dx,
        y,
        box.z1,
        Math.abs(dx) === 8 ? (y % 4 < 2 ? M.Hazard : M.HazardBlack) : 0
      );
      if (Math.abs(dx) < 8) model.set(cx + dx, y, box.z1 - 1, y % 2 ? M.Door : M.DoorDark);
    }
  // A pipe run along the south and the west walls.
  for (let x = box.x0; x <= box.x1; x++) {
    if (Math.abs(x - cx) <= 9) continue;
    model.set(x, 16, box.z1 + 1, M.Rust);
    model.set(x, 17, box.z1 + 1, M.Metal);
  }
  for (let z = box.z0; z <= box.z1; z++) model.set(box.x0 - 1, 16, z, M.Rust);
  // Chimneys with warning lights.
  chimney(model, box.x0 + 8, box.y1 + 1, box.z0 + 8, 40);
  if (index % 2 === 0) chimney(model, box.x0 + 20, box.y1 + 1, box.z0 + 8, 30);
}

function depot(model: VoxelModel, box: Box): void {
  const H = box.y1 - box.y0 + 1;
  fill(model, box, (_, y) => (y < 4 ? M.ConcreteDark : y > H - 3 ? M.PlasterDark : M.Plaster));
  walls(model, box, (a, y, length, side) => {
    if (side === 3) return 0; // the doors' side
    return y >= 10 && y < 16 && a > 3 && a < length - 4 && a % 10 < 5 ? M.GlassLitCold : 0;
  });
  // Three roll-up doors facing the taxi rank (+z), lit from inside.
  const D = box.z1;
  for (const center of [-5, 0, 5]) {
    const cx = Math.round((box.x0 + box.x1) / 2 + center / voxelSize);
    for (let y = 0; y < 13; y++) {
      for (let dx = -7; dx <= 7; dx++) {
        model.set(cx + dx, y, D, 0);
        model.set(cx + dx, y, D - 1, 0);
        model.set(cx + dx, y, D - 2, y < 3 ? M.Shopfront : y % 2 ? M.Door : M.DoorDark);
      }
    }
    for (let dx = -7; dx <= 7; dx++) model.set(cx + dx, 13, D, dx % 2 ? M.Hazard : M.HazardBlack);
    for (let dx = -4; dx <= 4; dx++) model.set(cx + dx, 14, D + 1, M.Lamp);
  }
  // The rooftop sign over the doors: «ТАКСИ» in black letters on amber light.
  const scale = 2;
  const width = textWidth('ТАКСИ', scale) + scale * 2;
  const left = ((box.x0 + box.x1) >> 1) - (width >> 1);
  const bottom = box.y1 + 3;
  const z = D - 4;
  model.box(left, bottom, z, left + width - 1, bottom + 5 * scale + 3, z, M.SignYellow);
  for (const post of [left + 3, left + width - 4])
    model.box(post, box.y1, z - 1, post, bottom, z - 1, M.MetalDark);
  letters(model, 'ТАКСИ', left + scale, bottom + 2, z + 1, 'z', M.SignBlack, scale);
}

/**
 * The stadium: a low bowl with rounded corners — a ribbed outer wall with arches at the
 * bottom and a warm light strip under the rim, tiers of seats with the crowd stepping
 * down to a little race oval in the middle, a floodlight mast over each corner and the
 * gate with its neon sign in the middle of the south face (towards the street).
 */
function stadium(
  model: VoxelModel,
  box: Box,
  random: (a: number, b: number, c: number) => number
): void {
  const { x0, x1, z0, z1 } = box;
  const H = box.y1 + 1;
  const corner = 16;
  const wall = 3;
  const tiers = 8;
  const tierDepth = 4;
  const tierRise = 3;
  const fieldAt = wall + tiers * tierDepth;
  const fieldTop = 2;
  const cx = (x0 + x1) / 2;
  const cz = (z0 + z1) / 2;
  const gate = Math.round(cx);
  const gateHalf = 12;
  const gateHeight = 16;
  /** How far a column is in from the rounded outline (< 0 = outside). */
  const inward = (x: number, z: number): number => {
    const qx = Math.max(x0 + corner - x, x - (x1 - corner), 0);
    const qz = Math.max(z0 + corner - z, z - (z1 - corner), 0);
    if (qx > 0 && qz > 0) return Math.floor(corner - Math.hypot(qx, qz));
    return Math.min(x - x0, x1 - x, z - z0, z1 - z);
  };
  const seats = [M.SeatRed, M.SeatBlue, M.SeatYellow];
  const crowd = [M.CrowdRed, M.CrowdBlue, M.CrowdYellow, M.CrowdGreen, M.CrowdWhite, M.CrowdViolet];
  const fx = (x1 - x0) / 2 - fieldAt;
  const fz = (z1 - z0) / 2 - fieldAt;

  for (let z = z0; z <= z1; z++) {
    for (let x = x0; x <= x1; x++) {
      const r = inward(x, z);
      if (r < 0) continue;
      if (r < wall) {
        // The outer wall: warm plaster over a dark plinth, its top a parapet.
        model.box(x, 0, z, x, H - 1, z, y =>
          y === H - 1
            ? M.Parapet
            : y < 2
              ? M.ConcreteDark
              : random(x, y >> 2, z) < 0.06
                ? M.PlasterDark
                : M.Plaster
        );
        continue;
      }
      if (r < fieldAt) {
        // A tier: its tread is seats, the front edge a concrete step; aisles every 30°.
        const t = Math.floor((r - wall) / tierDepth);
        const top = H - 4 - t * tierRise;
        const angle = Math.atan2(z - cz, x - cx) + Math.PI;
        const sector = (angle / (Math.PI * 2)) * 12;
        const aisle = sector % 1 < 0.06;
        const front = (r - wall) % tierDepth === tierDepth - 1;
        model.box(x, 0, z, x, top - 1, z, M.ConcreteDark);
        model.set(
          x,
          top,
          z,
          aisle || front ? M.Concrete : seats[Math.floor(sector) % seats.length]
        );
        // The crowd: a body and a head on most seats.
        if (!aisle && (r - wall) % tierDepth === 1 && random(x, t, z) < 0.6) {
          model.set(x, top + 1, z, crowd[Math.floor(random(z, x, 5) * crowd.length)]);
          model.set(x, top + 2, z, random(x, z, 6) < 0.75 ? M.Skin : M.SkinDark);
        }
        // LED boards round the pitch on the last tier's face.
        if (t === tiers - 1 && r === fieldAt - 1) {
          for (let y = fieldTop + 1; y < top - 1; y++) model.set(x, y, z, M.SignBlack);
          model.set(x, fieldTop + 2, z, Math.floor(sector) % 2 ? M.NeonCyan : M.NeonPink);
        }
        continue;
      }
      // The pitch: a little race oval round tired grass.
      model.box(x, 0, z, x, fieldTop - 1, z, M.ConcreteDark);
      const e = Math.hypot((x - cx) / fx, (z - cz) / fz);
      const stripe = Math.floor((x - x0) / 4) % 2 ? M.Turf : M.TurfDark;
      const surface =
        e > 0.92 || e < 0.5
          ? e > 0.96
            ? M.Concrete
            : stripe
          : e > 0.88 || e < 0.54
            ? Math.floor(Math.atan2(z - cz, x - cx) * 6) & 1
              ? M.Hazard
              : M.HazardBlack
            : Math.abs(e - 0.71) < 0.025 && Math.floor(Math.atan2(z - cz, x - cx) * 8) & 1
              ? M.LineWhite
              : M.Asphalt;
      model.set(x, fieldTop, z, surface);
    }
  }

  // Ribs up the outer wall and arches between them at the bottom, all the way round.
  for (let z = z0; z <= z1; z++) {
    for (let x = x0; x <= x1; x++) {
      if (inward(x, z) !== 0) continue;
      const straightX = x > x0 + corner && x < x1 - corner;
      const straightZ = z > z0 + corner && z < z1 - corner;
      if (!straightX && !straightZ) continue;
      const a = straightX ? x : z;
      const [ox, oz] = straightX ? [0, z === z0 ? -1 : 1] : [x === x0 ? -1 : 1, 0];
      if (straightX && z === z1 && Math.abs(x - gate) <= gateHalf + 2) continue;
      if (a % 8 === 0) {
        model.box(x + ox, 0, z + oz, x + ox, H - 2, z + oz, M.ConcreteDark);
        continue;
      }
      const inArch = a % 8;
      const archTop = inArch === 1 || inArch === 7 ? 4 : inArch === 2 || inArch === 6 ? 6 : 7;
      const lit = random(a >> 3, 11, ox + oz * 3) < 0.55;
      for (let y = 1; y < archTop; y++) {
        model.set(x, y, z, 0);
        model.set(x - ox, y, z - oz, lit ? M.Shopfront : M.Glass);
      }
      // A warm strip of lamps under the rim, and a row of small windows.
      model.set(x, H - 4, z, a % 4 === 0 ? M.NeonAmber : M.Lamp);
      if (inArch >= 3 && inArch <= 5)
        for (const y of [13, 14, 20, 21]) {
          model.set(x, y, z, 0);
          model.set(x - ox, y, z - oz, window(random(a >> 2, 12 + (y >> 3), oz)));
        }
    }
  }

  // The gate: a deep recess with a hazard frame, the lit tunnel behind its roll-up door.
  for (let x = gate - gateHalf; x <= gate + gateHalf; x++) {
    for (let y = 0; y < gateHeight; y++) {
      const edge = Math.abs(x - gate) === gateHalf || y === gateHeight - 1;
      if (edge) {
        model.set(x, y, z1 + 1, ((x + y) >> 1) % 2 ? M.Hazard : M.HazardBlack);
        continue;
      }
      for (let d = 0; d < wall + 1; d++) model.set(x, y, z1 - d, 0);
      model.set(
        x,
        y,
        z1 - wall - 1,
        y < 4 ? M.Shopfront : y > gateHeight - 4 ? (y % 2 ? M.Door : M.DoorDark) : M.Glass
      );
    }
    if (Math.abs(x - gate) < gateHalf) model.set(x, gateHeight, z1 + 1, M.Lamp);
  }
  neonSign(model, 'СТАДИОН', gate, gateHeight + 3, z1 + 1, 'z', M.NeonCyan, 2);

  // Floodlight masts over the four corners, their lamps turned to the pitch.
  for (const [sx, sz] of [
    [-1, -1],
    [1, -1],
    [-1, 1],
    [1, 1],
  ]) {
    const mx = Math.round((sx < 0 ? x0 + corner : x1 - corner) + sx * (corner - 2) * Math.SQRT1_2);
    const mz = Math.round((sz < 0 ? z0 + corner : z1 - corner) + sz * (corner - 2) * Math.SQRT1_2);
    const top = H + 30;
    model.box(mx, H, mz, mx, top, mz, M.MetalDark);
    for (let y = H + 3; y < top; y += 4) model.set(mx - sx, y, mz, M.Metal);
    model.box(mx - 2, top + 1, mz - 2, mx + 2, top + 3, mz + 2, M.MetalDark);
    for (let a = -2; a <= 2; a++)
      for (let y = top + 1; y <= top + 3; y++) {
        model.set(mx - sx * 2, y, mz + a, a % 2 ? M.Floodlight : M.Lamp);
        model.set(mx + a, y, mz - sz * 2, a % 2 ? M.Floodlight : M.Lamp);
      }
    model.set(mx, top + 4, mz, M.WarningLight);
  }
}

function roof(model: VoxelModel, box: Box): void {
  for (let z = box.z0; z <= box.z1; z++) {
    for (let x = box.x0; x <= box.x1; x++) {
      if (!model.get(x, box.y1, z) && !model.get(x, box.y1 - 1, z)) continue;
      const edge = x === box.x0 || z === box.z0 || x === box.x1 || z === box.z1;
      model.set(x, box.y1, z, edge ? M.Parapet : M.Roof);
      if (edge && !model.get(x, box.y1 + 1, z)) {
        model.set(x, box.y1 + 1, z, M.Parapet);
        model.set(x, box.y1 + 2, z, M.Parapet);
      }
    }
  }
}

/** An antenna mast with a blinking-red top (it does not blink: it is voxels). */
function mast(model: VoxelModel, x: number, base: number, z: number, height: number): void {
  model.box(x - 1, base, z - 1, x + 1, base, z + 1, M.MetalDark);
  model.box(x, base + 1, z, x, base + height, z, M.Metal);
  for (let y = base + 4; y < base + height; y += 5) {
    model.set(x - 1, y, z, M.MetalDark);
    model.set(x + 1, y, z, M.MetalDark);
  }
  model.set(x, base + height + 1, z, M.WarningLight);
}

/** A satellite dish turned to the south-west sky. */
function dish(model: VoxelModel, cx: number, base: number, cz: number): void {
  model.box(cx, base, cz, cx, base + 3, cz, M.MetalDark);
  for (let dy = -4; dy <= 4; dy++)
    for (let dx = -4; dx <= 4; dx++) {
      if (dx * dx + dy * dy > 18) continue;
      model.set(cx + dx, base + 8 + dy, cz + 1 + Math.round((dx * dx + dy * dy) / 9), M.Metal);
    }
  model.set(cx, base + 8, cz + 4, M.WarningLight);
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
  for (let y = base + 5; y < base + 15; y++) {
    for (let dz = -5; dz <= 5; dz++) {
      for (let dx = -5; dx <= 5; dx++) {
        if (dx * dx + dz * dz > 27) continue;
        model.set(
          cx + dx,
          y,
          cz + dz,
          y === base + 14 || (y - base) % 4 === 0 ? M.MetalDark : M.Rust
        );
      }
    }
  }
}

function chimney(model: VoxelModel, cx: number, base: number, cz: number, height: number): void {
  const top = Math.min(model.sy - 2, base + height);
  for (let y = base; y <= top; y++) {
    const fromTop = top - y;
    const band =
      fromTop <= 3 || (fromTop > 7 && fromTop <= 10)
        ? M.StripeRed
        : fromTop <= 10
          ? M.StripeWhite
          : M.BrickDark;
    for (let dz = -4; dz <= 4; dz++) {
      for (let dx = -4; dx <= 4; dx++) {
        const r = dx * dx + dz * dz;
        if (r > 17) continue;
        model.set(cx + dx, y, cz + dz, y === top && r < 6 ? 0 : band);
      }
    }
  }
  model.set(cx + 4, top - 2, cz, M.WarningLight);
  model.set(cx - 4, top - 2, cz, M.WarningLight);
  model.set(cx, top - 2, cz + 4, M.WarningLight);
}

// ---- lettering ----------------------------------------------------------------------------

/** What the shops' neon says: our own words, a megablock each. */
export const signWords = ['РАМЕН', 'ОТЕЛЬ', 'БАР', 'АПТЕКА', 'ЛОМБАРД', 'КИНО'] as const;

const glyphs: Record<string, string[]> = {
  А: ['010', '101', '111', '101', '101'],
  Б: ['111', '100', '111', '101', '111'],
  Г: ['111', '100', '100', '100', '100'],
  Д: ['0110', '1010', '1010', '1111', '1001'],
  Е: ['111', '100', '110', '100', '111'],
  Ж: ['10101', '10101', '01110', '10101', '10101'],
  И: ['1001', '1001', '1011', '1101', '1001'],
  К: ['101', '110', '100', '110', '101'],
  Л: ['011', '101', '101', '101', '101'],
  М: ['10001', '11011', '10101', '10001', '10001'],
  Н: ['101', '101', '111', '101', '101'],
  О: ['111', '101', '101', '101', '111'],
  П: ['111', '101', '101', '101', '101'],
  Р: ['110', '101', '110', '100', '100'],
  С: ['111', '100', '100', '100', '111'],
  Т: ['111', '010', '010', '010', '010'],
  Ь: ['100', '100', '111', '101', '111'],
  В: ['110', '101', '110', '101', '110'],
  У: ['101', '101', '011', '001', '110'],
  Ш: ['10101', '10101', '10101', '10101', '11111'],
  Ы: ['10001', '10001', '11101', '10101', '11101'],
  '-': ['000', '000', '111', '000', '000'],
};

/** A letter's rows (top first), '1' = lit. */
export function glyph(letter: string): readonly string[] {
  return glyphs[letter];
}

export function textWidth(text: string, scale: number): number {
  return [...text].reduce((sum, letter) => sum + (glyphs[letter][0].length + 1) * scale, -scale);
}

/** Raised letters along x (`along` 'z' means the sign faces +z) or along z (facing −x). */
export function letters(
  model: VoxelModel,
  text: string,
  left: number,
  bottom: number,
  at: number,
  facing: 'z' | 'x',
  material: number,
  scale: number
): void {
  let cursor = left;
  for (const letter of text) {
    const glyph = glyphs[letter];
    for (const [row, line] of glyph.entries()) {
      for (const [column, bit] of [...line].entries()) {
        if (bit !== '1') continue;
        const y = bottom + (4 - row) * scale;
        for (let sy = 0; sy < scale; sy++)
          for (let sa = 0; sa < scale; sa++) {
            const a = cursor + column * scale + sa;
            if (facing === 'z') model.set(a, y + sy, at, material);
            else model.set(at, y + sy, a, material);
          }
      }
    }
    cursor += (glyph[0].length + 1) * scale;
  }
}

/** A neon word on a dark backing board, centred on `center`. */
export function neonSign(
  model: VoxelModel,
  text: string,
  center: number,
  bottom: number,
  at: number,
  facing: 'z' | 'x',
  color: number,
  scale: number
): void {
  const width = textWidth(text, scale);
  const left = center - (width >> 1);
  for (let a = left - 2; a < left + width + 2; a++)
    for (let y = bottom - 1; y < bottom + 5 * scale + 1; y++) {
      if (facing === 'z') model.set(a, y, at, M.SignBlack);
      else model.set(at, y, a, M.SignBlack);
    }
  letters(model, text, left, bottom, facing === 'z' ? at + 1 : at - 1, facing, color, scale);
}
