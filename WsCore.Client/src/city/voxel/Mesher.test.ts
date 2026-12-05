import { describe, expect, it } from 'vitest';
import { mergeMeshes, meshModel, type Palette } from './Mesher';
import { VoxelModel } from './VoxelModel';

const palette: Palette = [
  undefined,
  { r: 1, g: 1, b: 1, jitter: 0, emissive: 0 },
  { r: 1, g: 0, b: 0, jitter: 0, emissive: 0 },
  { r: 1, g: 1, b: 0, jitter: 0, emissive: 1 },
];
const quads = (mesh: { indices: Uint32Array }) => mesh.indices.length / 6;

function normalOf(mesh: ReturnType<typeof meshModel>, quad: number): number[] {
  return [...mesh.normals.slice(quad * 12, quad * 12 + 3)];
}

/** Geometric normal of a quad's first triangle, from its winding. */
function windingOf(mesh: ReturnType<typeof meshModel>, quad: number): number[] {
  const [a, b, c] = [...mesh.indices.slice(quad * 6, quad * 6 + 3)].map(i => [
    ...mesh.positions.slice(i * 3, i * 3 + 3),
  ]);
  const e1 = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
  const e2 = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
  return [
    Math.sign(e1[1] * e2[2] - e1[2] * e2[1]),
    Math.sign(e1[2] * e2[0] - e1[0] * e2[2]),
    Math.sign(e1[0] * e2[1] - e1[1] * e2[0]),
  ];
}

describe('voxel mesher', () => {
  it('draws a lone voxel as six outward-facing quads', () => {
    const model = new VoxelModel(1, 1, 1);
    model.set(0, 0, 0, 1);
    const mesh = meshModel(model, { palette, voxelSize: 0.5 });
    expect(quads(mesh)).toBe(6);
    for (let q = 0; q < 6; q++) expect(windingOf(mesh, q)).toEqual(normalOf(mesh, q));
    expect(Math.max(...mesh.positions)).toBeCloseTo(0.5, 2);
  });

  it('merges a solid box into one quad per side and hides inner faces', () => {
    const model = new VoxelModel(4, 3, 5);
    model.box(0, 0, 0, 3, 2, 4, 1);
    expect(quads(meshModel(model, { palette, voxelSize: 1 }))).toBe(6);
  });

  it('keeps materials apart', () => {
    const model = new VoxelModel(2, 1, 1);
    model.set(0, 0, 0, 1);
    model.set(1, 0, 0, 2);
    // Top, bottom, front and back split in two; the two end caps stay whole.
    expect(quads(meshModel(model, { palette, voxelSize: 1 }))).toBe(10);
  });

  it('darkens the floor where it meets a wall', () => {
    const model = new VoxelModel(3, 2, 1);
    model.box(0, 0, 0, 2, 0, 0, 1);
    model.set(2, 1, 0, 1);
    const mesh = meshModel(model, { palette, voxelSize: 1 });
    // The floor's top face next to the wall has corners at x = 2 that are occluded.
    let darkest = 1;
    for (let i = 0; i < mesh.positions.length / 3; i++) {
      const [x, y] = [mesh.positions[i * 3], mesh.positions[i * 3 + 1]];
      if (Math.abs(y - 1) < 0.01 && Math.abs(x - 2) < 0.01 && mesh.normals[i * 3 + 1] === 1)
        darkest = Math.min(darkest, mesh.colors[i * 3]);
    }
    expect(darkest).toBeLessThan(0.9);
  });

  it('leaves self-lit materials unshaded', () => {
    const model = new VoxelModel(3, 2, 1);
    model.box(0, 0, 0, 2, 0, 0, 3);
    model.set(2, 1, 0, 1);
    const mesh = meshModel(model, { palette, voxelSize: 1 });
    for (let i = 0; i < mesh.positions.length / 3; i++) {
      if (mesh.surface[i * 2 + 1] === 1) expect(mesh.colors[i * 3]).toBe(1);
    }
  });

  it('culls faces against solid neighbours outside the model and skips the bottom', () => {
    const model = new VoxelModel(1, 1, 1);
    model.set(0, 0, 0, 1);
    const mesh = meshModel(model, {
      palette,
      voxelSize: 1,
      origin: [10, 0, 0],
      outside: x => x === 11,
      skipBottom: true,
    });
    expect(quads(mesh)).toBe(4);
    expect(Math.min(...mesh.positions.filter((_, i) => i % 3 === 0))).toBeCloseTo(10, 2);
  });

  it('merges meshes with offsets and re-bases indices', () => {
    const model = new VoxelModel(1, 1, 1);
    model.set(0, 0, 0, 1);
    const one = meshModel(model, { palette, voxelSize: 1 });
    const merged = mergeMeshes([{ mesh: one }, { mesh: one, offset: [5, 0, 0] }]);
    expect(quads(merged)).toBe(12);
    expect(Math.max(...merged.indices)).toBe(47);
    expect(Math.max(...merged.positions)).toBeCloseTo(6, 2);
  });
});
