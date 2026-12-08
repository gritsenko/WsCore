import type { VoxelModel } from './VoxelModel';

/** How one material looks: linear RGB, per-voxel brightness noise, self-lit share. */
export interface VoxelMaterial {
  r: number;
  g: number;
  b: number;
  jitter: number;
  emissive: number;
}

export type Palette = ReadonlyArray<VoxelMaterial | undefined>;

/** Plain arrays for a BufferGeometry, kept free of three.js so meshing is testable. */
export interface MeshData {
  positions: Float32Array;
  normals: Float32Array;
  colors: Float32Array;
  /** Per vertex: x = per-voxel noise amount, y = self-lit share. */
  surface: Float32Array;
  indices: Uint32Array;
}

export interface MeshOptions {
  palette: Palette;
  /** World size of one voxel. */
  voxelSize: number;
  /** Where the model's voxel (0, 0, 0) sits, in world voxels. */
  origin?: readonly [number, number, number];
  /** Solidity outside the model, in world voxels: culls hidden faces and darkens contact. */
  outside?: (x: number, y: number, z: number) => boolean;
  /** Skip faces pointing down out of the model's bottom layer (never seen from above). */
  skipBottom?: boolean;
}

/** Brightness by ambient occlusion level: 0 = a corner closed on both sides, 3 = open. */
const aoCurve = [0.5, 0.68, 0.84, 1];
/** In voxels; far below a pixel. */
const seamOverlap = 0.004;

class Builder {
  positions: number[] = [];
  normals: number[] = [];
  colors: number[] = [];
  surface: number[] = [];
  indices: number[] = [];

  build(): MeshData {
    return {
      positions: new Float32Array(this.positions),
      normals: new Float32Array(this.normals),
      colors: new Float32Array(this.colors),
      surface: new Float32Array(this.surface),
      indices: new Uint32Array(this.indices),
    };
  }
}

/**
 * Greedy-meshes a voxel model: one quad per visible face run, with baked per-vertex
 * ambient occlusion. Faces merge only when their material matches and their four
 * corners are equally lit, so the AO gradients stay one voxel wide.
 */
export function meshModel(model: VoxelModel, options: MeshOptions): MeshData {
  const out = new Builder();
  appendModel(out, model, options);
  return out.build();
}

function appendModel(out: Builder, model: VoxelModel, options: MeshOptions): void {
  const { palette, voxelSize: size, outside, skipBottom } = options;
  const [ox, oy, oz] = options.origin ?? [0, 0, 0];
  const dims = [model.sx, model.sy, model.sz];
  const p = [0, 0, 0];
  const data = model.data;
  const strides = [1, model.sx, model.sx * model.sy];
  const solid = (x: number, y: number, z: number): boolean =>
    x >= 0 && y >= 0 && z >= 0 && x < dims[0] && y < dims[1] && z < dims[2]
      ? data[x + strides[1] * y + strides[2] * z] !== 0
      : outside !== undefined && outside(x + ox, y + oy, z + oz);

  for (let d = 0; d < 3; d++) {
    const u = (d + 1) % 3;
    const v = (d + 2) % 3;
    const du = dims[u];
    const dv = dims[v];
    const sd = strides[d];
    const su = strides[u];
    const sv = strides[v];
    const mask = new Int32Array(du * dv);
    const eu = [0, 0, 0];
    const ev = [0, 0, 0];
    eu[u] = 1;
    ev[v] = 1;
    for (const side of [-1, 1]) {
      for (let s = 0; s < dims[d]; s++) {
        // Only the bottom layer's downward faces are skipped; inner overhangs stay.
        const skipSlice = skipBottom === true && d === 1 && side === -1 && s === 0;
        // The neighbour on the face's side is inside the model: read it straight from the array.
        const neighbourInside = s + side >= 0 && s + side < dims[d];
        let n = 0;
        for (let j = 0; j < dv; j++) {
          let at = s * sd + j * sv;
          for (let i = 0; i < du; i++, n++, at += su) {
            const material = data[at];
            if (material === 0 || skipSlice) {
              mask[n] = 0;
              continue;
            }
            if (neighbourInside && data[at + side * sd] !== 0) {
              mask[n] = 0;
              continue;
            }
            p[d] = s;
            p[u] = i;
            p[v] = j;
            const qx = p[0] + (d === 0 ? side : 0);
            const qy = p[1] + (d === 1 ? side : 0);
            const qz = p[2] + (d === 2 ? side : 0);
            if (!neighbourInside && solid(qx, qy, qz)) {
              mask[n] = 0;
              continue;
            }
            let key = material;
            if (!palette[material]?.emissive) {
              // Corners in order (-u,-v) (+u,-v) (+u,+v) (-u,+v), sampled in the open layer.
              for (let c = 0; c < 4; c++) {
                const su = c === 1 || c === 2 ? 1 : -1;
                const sv = c >= 2 ? 1 : -1;
                const a = solid(qx + eu[0] * su, qy + eu[1] * su, qz + eu[2] * su) ? 1 : 0;
                const b = solid(qx + ev[0] * sv, qy + ev[1] * sv, qz + ev[2] * sv) ? 1 : 0;
                const corner = solid(
                  qx + eu[0] * su + ev[0] * sv,
                  qy + eu[1] * su + ev[1] * sv,
                  qz + eu[2] * su + ev[2] * sv
                )
                  ? 1
                  : 0;
                const ao = a && b ? 0 : 3 - (a + b + corner);
                key |= ao << (8 + c * 2);
              }
            } else {
              key |= 0xff << 8;
            }
            mask[n] = key;
          }
        }

        n = 0;
        for (let j = 0; j < dv; j++) {
          for (let i = 0; i < du;) {
            const key = mask[n];
            if (key === 0) {
              i++;
              n++;
              continue;
            }
            const ao = key >> 8;
            const uniform = ao === 0 || ao === 0x55 || ao === 0xaa || ao === 0xff;
            let w = 1;
            let h = 1;
            if (uniform) {
              while (i + w < du && mask[n + w] === key) w++;
              grow: for (; j + h < dv; h++) {
                for (let k = 0; k < w; k++) {
                  if (mask[n + k + h * du] !== key) break grow;
                }
              }
            }
            p[d] = s + (side > 0 ? 1 : 0);
            p[u] = i;
            p[v] = j;
            emitQuad(out, palette, key, d, u, v, side, p, w, h, size, ox, oy, oz);
            for (let l = 0; l < h; l++) {
              for (let k = 0; k < w; k++) mask[n + k + l * du] = 0;
            }
            i += w;
            n += w;
          }
        }
      }
    }
  }
}

function emitQuad(
  out: Builder,
  palette: Palette,
  key: number,
  d: number,
  u: number,
  v: number,
  side: number,
  p: number[],
  w: number,
  h: number,
  size: number,
  ox: number,
  oy: number,
  oz: number
): void {
  const material = palette[key & 0xff] ?? { r: 1, g: 0, b: 1, jitter: 0, emissive: 0 };
  const base = out.positions.length / 3;
  const ao = [(key >> 8) & 3, (key >> 10) & 3, (key >> 12) & 3, (key >> 14) & 3];
  const normal = [0, 0, 0];
  normal[d] = side;
  for (let c = 0; c < 4; c++) {
    const corner = [p[0], p[1], p[2]];
    // Grown a hair past its edges: where a merged quad meets several small ones (a
    // T-junction) the shared edge isn't watertight, and pixels would drop through.
    corner[u] += c === 1 || c === 2 ? w + seamOverlap : -seamOverlap;
    corner[v] += c >= 2 ? h + seamOverlap : -seamOverlap;
    out.positions.push((corner[0] + ox) * size, (corner[1] + oy) * size, (corner[2] + oz) * size);
    out.normals.push(normal[0], normal[1], normal[2]);
    const light = material.emissive ? 1 : aoCurve[ao[c]];
    out.colors.push(material.r * light, material.g * light, material.b * light);
    out.surface.push(material.jitter, material.emissive);
  }
  // Split along the diagonal whose ends are lit alike, so AO doesn't crease.
  const flip = ao[0] + ao[2] < ao[1] + ao[3];
  const tris = flip ? [0, 1, 3, 1, 2, 3] : [0, 1, 2, 0, 2, 3];
  if (side < 0) {
    for (let t = 0; t < 6; t += 3)
      out.indices.push(base + tris[t], base + tris[t + 2], base + tris[t + 1]);
  } else {
    for (const t of tris) out.indices.push(base + t);
  }
}

/** Joins mesh pieces into one, optionally moved by an offset in world units. */
export function mergeMeshes(
  parts: ReadonlyArray<{ mesh: MeshData; offset?: readonly [number, number, number] }>
): MeshData {
  let vertices = 0;
  let indices = 0;
  for (const { mesh } of parts) {
    vertices += mesh.positions.length / 3;
    indices += mesh.indices.length;
  }
  const merged: MeshData = {
    positions: new Float32Array(vertices * 3),
    normals: new Float32Array(vertices * 3),
    colors: new Float32Array(vertices * 3),
    surface: new Float32Array(vertices * 2),
    indices: new Uint32Array(indices),
  };
  let vertex = 0;
  let index = 0;
  for (const { mesh, offset } of parts) {
    const count = mesh.positions.length / 3;
    const [dx, dy, dz] = offset ?? [0, 0, 0];
    for (let i = 0; i < count; i++) {
      merged.positions[(vertex + i) * 3] = mesh.positions[i * 3] + dx;
      merged.positions[(vertex + i) * 3 + 1] = mesh.positions[i * 3 + 1] + dy;
      merged.positions[(vertex + i) * 3 + 2] = mesh.positions[i * 3 + 2] + dz;
    }
    merged.normals.set(mesh.normals, vertex * 3);
    merged.colors.set(mesh.colors, vertex * 3);
    merged.surface.set(mesh.surface, vertex * 2);
    for (let i = 0; i < mesh.indices.length; i++)
      merged.indices[index + i] = mesh.indices[i] + vertex;
    vertex += count;
    index += mesh.indices.length;
  }
  return merged;
}
