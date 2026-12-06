/** World size of one voxel; every voxel game on this engine shares it (the pixel grid is tuned to it). */
export const voxelSize = 0.25;

/** A dense box of voxels; each cell holds a material id (0 = empty). */
export class VoxelModel {
  readonly data: Uint8Array;

  constructor(
    readonly sx: number,
    readonly sy: number,
    readonly sz: number
  ) {
    this.data = new Uint8Array(sx * sy * sz);
  }

  contains(x: number, y: number, z: number): boolean {
    return x >= 0 && y >= 0 && z >= 0 && x < this.sx && y < this.sy && z < this.sz;
  }

  get(x: number, y: number, z: number): number {
    return this.contains(x, y, z) ? this.data[x + this.sx * (y + this.sy * z)] : 0;
  }

  set(x: number, y: number, z: number, material: number): void {
    if (this.contains(x, y, z)) this.data[x + this.sx * (y + this.sy * z)] = material;
  }

  /** Fills the inclusive box, clipped to the model. */
  box(
    x0: number,
    y0: number,
    z0: number,
    x1: number,
    y1: number,
    z1: number,
    material: number | ((x: number, y: number, z: number) => number)
  ): void {
    const fx = Math.max(0, Math.min(x0, x1));
    const tx = Math.min(this.sx - 1, Math.max(x0, x1));
    const fy = Math.max(0, Math.min(y0, y1));
    const ty = Math.min(this.sy - 1, Math.max(y0, y1));
    const fz = Math.max(0, Math.min(z0, z1));
    const tz = Math.min(this.sz - 1, Math.max(z0, z1));
    for (let z = fz; z <= tz; z++) {
      for (let y = fy; y <= ty; y++) {
        let index = fx + this.sx * (y + this.sy * z);
        for (let x = fx; x <= tx; x++, index++) {
          this.data[index] = typeof material === 'number' ? material : material(x, y, z);
        }
      }
    }
  }
}

/** A stable pseudo-random number in [0, 1) for integer coordinates. */
export function hash3(x: number, y: number, z: number, seed = 0): number {
  let h =
    Math.imul(x | 0, 0x27d4eb2d) ^ Math.imul(y | 0, 0x165667b1) ^ Math.imul(z | 0, 0x1b873593);
  h = Math.imul(h ^ seed ^ (h >>> 15), 0x2c1b3c6d);
  h = Math.imul(h ^ (h >>> 12), 0x297a2d39);
  return ((h ^ (h >>> 15)) >>> 0) / 4294967296;
}
