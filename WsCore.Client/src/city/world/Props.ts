import { hash3, VoxelModel } from '../../voxel/VoxelModel';
import { M } from './Materials';

/** A sodium street lamp whose arm points 0 = +x, 1 = +z, 2 = −x, 3 = −z. */
export function lampModel(facing: number): VoxelModel {
  const size = 13;
  const model = new VoxelModel(size, 22, size);
  const c = size >> 1;
  const [dx, dz] = [
    [1, 0],
    [0, 1],
    [-1, 0],
    [0, -1],
  ][facing];
  model.box(c - 1, 0, c - 1, c + 1, 1, c + 1, M.ConcreteDark);
  model.box(c, 2, c, c, 19, c, M.MetalDark);
  // A hazard band at bumper height.
  model.set(c, 4, c, M.Hazard);
  model.set(c, 5, c, M.HazardBlack);
  for (let i = 1; i <= 5; i++) model.set(c + dx * i, 19, c + dz * i, M.MetalDark);
  for (let i = 3; i <= 6; i++) {
    model.set(c + dx * i, 20, c + dz * i, M.MetalDark);
    model.set(c + dx * i, 18, c + dz * i, M.Lamp);
    model.set(c + dx * i + dz, 19, c + dz * i + dx, M.MetalDark);
    model.set(c + dx * i - dz, 19, c + dz * i - dx, M.MetalDark);
  }
  return model;
}

/** Where a lamp's light falls: the head's offset from the pole, in voxels along its arm. */
export const lampReach = 4.5;

/** A concrete planter with a dead tree in it: bare branches, a few withered leaves. */
export function planterModel(variant: number): VoxelModel {
  const size = 15;
  const model = new VoxelModel(size, 26, size);
  const c = size >> 1;
  model.box(c - 3, 0, c - 3, c + 3, 3, c + 3, M.Planter);
  model.box(c - 2, 3, c - 2, c + 2, 3, c + 2, M.PlanterSoil);
  const trunk = 9 + (variant % 3);
  model.box(c, 4, c, c, trunk + 4, c, M.Trunk);
  // Branches: crooked lines up and out, then twigs.
  const branches = 4 + (variant % 2);
  for (let b = 0; b < branches; b++) {
    const angle = (b / branches) * Math.PI * 2 + variant;
    const ax = Math.cos(angle);
    const az = Math.sin(angle);
    const start = trunk - 2 + (b % 3) * 2;
    for (let i = 1; i <= 5; i++) {
      const x = Math.round(c + ax * i);
      const z = Math.round(c + az * i);
      const y = start + Math.round(i * 0.8);
      model.set(x, y, z, M.Trunk);
      if (i >= 3 && hash3(x, y, z, variant) < 0.35) model.set(x, y + 1, z, M.LeafDead);
    }
  }
  return model;
}

/** A ventilation box: a metal housing with a fan grille on top. */
export function ventModel(): VoxelModel {
  const model = new VoxelModel(8, 7, 8);
  model.box(0, 0, 0, 7, 5, 7, (x, y, z) =>
    y === 0 ? M.MetalDark : (x + z) % 7 === 0 && y > 1 ? M.Rust : M.Metal
  );
  for (let x = 1; x <= 6; x++)
    for (let z = 1; z <= 6; z++) model.set(x, 6, z, x % 2 ? M.Grate : M.MetalDark);
  // Louvres on the sides.
  for (let y = 2; y <= 4; y += 2) {
    model.box(1, y, 0, 6, y, 0, M.Grate);
    model.box(0, y, 1, 0, y, 6, M.Grate);
  }
  return model;
}

/** A concrete road block with hazard stripes, lying along x or z. */
export function barrierModel(along: 'x' | 'z'): VoxelModel {
  const length = 12;
  const width = 4;
  const model = new VoxelModel(along === 'x' ? length : width, 4, along === 'x' ? width : length);
  for (let l = 0; l < length; l++)
    for (let w = 0; w < width; w++)
      for (let y = 0; y < 4; y++) {
        // Narrower at the top.
        if (y >= 2 && (w === 0 || w === width - 1)) continue;
        const material = y >= 2 ? (Math.floor(l / 3) % 2 ? M.HazardBlack : M.Hazard) : M.Concrete;
        if (along === 'x') model.set(l, y, w, material);
        else model.set(w, y, l, material);
      }
  return model;
}

/** A shipping container lying along x or z: corrugated sides, end doors, rust. */
export function containerModel(along: 'x' | 'z', color: M): VoxelModel {
  const length = 24;
  const width = 10;
  const height = 10;
  const model = new VoxelModel(
    along === 'x' ? length : width,
    height,
    along === 'x' ? width : length
  );
  for (let l = 0; l < length; l++) {
    for (let w = 0; w < width; w++) {
      for (let y = 0; y < height; y++) {
        const side = w === 0 || w === width - 1;
        // Every other column of the side walls is pushed in: real corrugation, with AO.
        if (side && l % 2 === 1 && y > 0 && y < height - 1 && l > 0 && l < length - 1) continue;
        let material: number = color;
        if (l === length - 1 && (w === 4 || w === 5 || ((w === 2 || w === 7) && y > 1 && y < 8)))
          material = M.MetalDark;
        if (y === 0) material = M.MetalDark;
        else if (hash3(l >> 1, y >> 1, w, color) < 0.12) material = M.Rust;
        if (along === 'x') model.set(l, y, w, material);
        else model.set(w, y, l, material);
      }
    }
  }
  return model;
}

/** The wall along the district's limit: concrete, hazard-striped on top. */
export function wallModel(along: 'x' | 'z', length: number): VoxelModel {
  const thick = 3;
  const model = new VoxelModel(along === 'x' ? length : thick, 7, along === 'x' ? thick : length);
  model.box(0, 0, 0, model.sx - 1, 6, model.sz - 1, (x, y, z) => {
    const l = along === 'x' ? x : z;
    if (y >= 5) return Math.floor(l / 6) % 2 ? M.HazardBlack : M.Hazard;
    return l % 24 === 0 ? M.ConcreteDark : hash3(l >> 2, y, 0) < 0.1 ? M.Rust : M.Concrete;
  });
  return model;
}

/**
 * A block of the city beyond the wall: a dark slab with a scatter of lit windows and a
 * light on top. Never reached by cars; cheap (windows are painted on, not cut in).
 */
export function outskirtModel(
  width: number,
  height: number,
  depth: number,
  seed: number
): VoxelModel {
  const model = new VoxelModel(width, height + 2, depth);
  model.box(0, 0, 0, width - 1, height - 1, depth - 1, (x, y, z) => {
    const edge = x === 0 || z === 0 || x === width - 1 || z === depth - 1;
    if (!edge || y < 4) return y === height - 1 ? M.Roof : M.PanelDark;
    const a = x === 0 || x === width - 1 ? z : x;
    if (y % 6 < 3 || a % 4 > 1) return (y >> 3) % 2 ? M.PanelDark : M.Panel;
    const lit = hash3(a >> 1, y >> 2, x + z * 7, seed);
    return lit < 0.18 ? M.GlassLit : lit < 0.24 ? M.GlassLitCold : M.Glass;
  });
  model.set(width >> 1, height, depth >> 1, M.MetalDark);
  model.set(width >> 1, height + 1, depth >> 1, M.WarningLight);
  return model;
}
