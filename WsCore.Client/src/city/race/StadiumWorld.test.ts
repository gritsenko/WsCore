import { describe, expect, it } from 'vitest';
import type { MeshData } from '../../voxel/Mesher';
import { buildStadium, stadiumTrack } from './StadiumWorld';

const { centre, halfWidth } = stadiumTrack;

/** Distance from a point to the track's centre line. */
function toLine(x: number, z: number): number {
  let best = Infinity;
  for (let i = 0; i < centre.length; i++) {
    const [ax, az] = centre[i];
    const [bx, bz] = centre[(i + 1) % centre.length];
    const dx = bx - ax;
    const dz = bz - az;
    const t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz)));
    best = Math.min(best, Math.hypot(x - ax - dx * t, z - az - dz * t));
  }
  return best;
}

describe('the stadium', () => {
  const started = performance.now();
  const stadium = buildStadium();
  const seconds = (performance.now() - started) / 1000;

  it('meshes quickly enough to build when a race starts', () => {
    const quads = [...stadium.chunks, ...stadium.occluders].reduce(
      (sum, chunk) => sum + chunk.indices.length / 6,
      0
    );
    expect(stadium.chunks.length).toBeGreaterThan(20);
    expect(stadium.occluders.length).toBeGreaterThan(0);
    expect(quads).toBeLessThan(900_000);
    expect(seconds).toBeLessThan(8);
  });

  it('puts the cars on asphalt everywhere on the track', () => {
    for (const [x, z] of centre) expect(stadium.groundTop(x, z)).toBe(0.25);
    for (const slot of stadiumTrack.grid) expect(stadium.groundTop(slot.x, slot.z)).toBe(0.25);
    for (const bonus of stadiumTrack.bonuses)
      expect(stadium.groundTop(bonus.x, bonus.z)).toBe(0.25);
  });

  it('raises the walls just beyond the track’s edge, low', () => {
    let walls = 0;
    let checked = 0;
    for (let i = 0; i < centre.length; i += 3) {
      const [ax, az] = centre[i];
      const [bx, bz] = centre[(i + 1) % centre.length];
      const length = Math.hypot(bx - ax, bz - az);
      const [rx, rz] = [-(bz - az) / length, (bx - ax) / length];
      for (const side of [-1, 1]) {
        const x = ax + rx * side * (halfWidth + 0.15);
        const z = az + rz * side * (halfWidth + 0.15);
        const d = toLine(x, z);
        if (d < halfWidth + 0.05 || d > halfWidth + 0.3) continue;
        checked++;
        const top = stadium.groundTop(x, z);
        expect(top).toBeGreaterThanOrEqual(0.5);
        expect(top).toBeLessThanOrEqual(1.5);
        if (top > 0.5) walls++;
      }
    }
    expect(checked).toBeGreaterThan(100);
    // Between the tyres of a stack there is gravel; elsewhere the wall stands right there.
    expect(walls / checked).toBeGreaterThan(0.8);
  });

  it('keeps everything tall away from the track, but the start gantry', () => {
    const tall = (meshes: MeshData[], allowed: (x: number, z: number) => boolean) => {
      const { bounds } = stadiumTrack;
      const near: string[] = [];
      for (const mesh of meshes) {
        const p = mesh.positions;
        for (let i = 0; i < p.length; i += 3) {
          const [x, y, z] = [p[i], p[i + 1], p[i + 2]];
          if (y <= 1.5 + 0.25) continue;
          if (x < bounds.minX || x > bounds.maxX || z < bounds.minZ || z > bounds.maxZ) continue;
          if (allowed(x, z)) continue;
          if (toLine(x, z) < halfWidth + 2) near.push(`${x}, ${y}, ${z}`);
        }
      }
      return near;
    };
    expect(tall(stadium.chunks, () => false).slice(0, 5)).toEqual([]);
    const [sx, sz] = centre[0];
    expect(
      tall(stadium.occluders, (x, z) => Math.hypot(x - sx, z - sz) < halfWidth + 3).slice(0, 5)
    ).toEqual([]);
  });
});
