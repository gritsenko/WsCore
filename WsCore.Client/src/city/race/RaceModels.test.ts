import { describe, expect, it } from 'vitest';
import type { MeshData } from '../../voxel/Mesher';
import {
  bulletMesh,
  mineMesh,
  pickupColors,
  pickupMesh,
  rocketMesh,
  type PickupKind,
} from './RaceModels';

const bounds = (mesh: MeshData, axis: number) => {
  const values = mesh.positions.filter((_, i) => i % 3 === axis);
  return [Math.min(...values), Math.max(...values)];
};

describe('race models', () => {
  it('builds every pickup about a unit and a half, centred on its bottom', () => {
    for (const kind of [0, 1, 2, 3] as PickupKind[]) {
      const mesh = pickupMesh(kind);
      expect(mesh.indices.length).toBeGreaterThan(0);
      const [minX, maxX] = bounds(mesh, 0);
      const [minY, maxY] = bounds(mesh, 1);
      const [minZ, maxZ] = bounds(mesh, 2);
      expect(minX).toBeCloseTo(-maxX, 2);
      expect(minZ).toBeCloseTo(-maxZ, 2);
      expect(minY).toBeCloseTo(0, 2);
      expect(maxX - minX).toBeGreaterThanOrEqual(1.2);
      expect(maxX - minX).toBeLessThanOrEqual(1.8);
      expect(maxY).toBeLessThanOrEqual(1.8);
      expect(pickupColors[kind]).toBeGreaterThan(0);
    }
    expect(new Set(Object.values(pickupColors)).size).toBe(4);
  });

  it('lays a flat mine, its light only when armed', () => {
    const armed = mineMesh(true);
    const idle = mineMesh(false);
    for (const mesh of [armed, idle]) {
      const [minY, maxY] = bounds(mesh, 1);
      expect(minY).toBeCloseTo(0, 2);
      expect(maxY).toBeLessThanOrEqual(0.51);
      expect(bounds(mesh, 0)[1] * 2).toBeGreaterThanOrEqual(1);
    }
    // Self-lit share per vertex: the armed light glows.
    const glow = (mesh: MeshData) => Math.max(...mesh.surface.filter((_, i) => i % 2 === 1));
    expect(glow(armed)).toBeGreaterThan(glow(idle));
  });

  it('points the rocket and the tracer along −z, each with a glowing end', () => {
    for (const [mesh, length] of [
      [rocketMesh(), 1.75],
      [bulletMesh(), 1],
    ] as const) {
      const [minZ, maxZ] = bounds(mesh, 2);
      const [minY, maxY] = bounds(mesh, 1);
      expect(maxZ - minZ).toBeCloseTo(length, 2);
      expect(minZ).toBeCloseTo(-maxZ, 2);
      expect(minY).toBeCloseTo(-maxY, 2);
      expect(Math.max(...mesh.surface.filter((_, i) => i % 2 === 1))).toBeGreaterThan(0.5);
    }
  });
});
