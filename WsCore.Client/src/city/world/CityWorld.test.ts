import { describe, expect, it } from 'vitest';
import { carRadius, mapCollision } from '../Driving';
import { taxiMesh } from './CarModel';
import { carPaint, carPaints } from './Paint';
import { hiddenBehind } from '../Camera';
import { bay, buildCity, cityMap, massing } from './CityWorld';

describe('voxel city', () => {
  const started = performance.now();
  const city = buildCity();
  const seconds = (performance.now() - started) / 1000;

  it('meshes the district quickly enough to build on page load', () => {
    const quads = [...city.chunks, ...city.occluders].reduce(
      (sum, chunk) => sum + chunk.indices.length / 6,
      0
    );
    expect(city.chunks.length).toBeGreaterThan(20);
    expect(city.occluders.length).toBeGreaterThan(0);
    expect(quads).toBeLessThan(900_000);
    expect(seconds).toBeLessThan(8);
  });

  it('puts the road below the sidewalk and the grass', () => {
    expect(city.groundTop(28, 0)).toBe(0.25); // a road
    expect(city.groundTop(28 + 11.5, 0)).toBe(0.5); // its sidewalk
    expect(city.groundTop(-56, -44)).toBe(0.5); // a yard inside a block
  });

  it('keeps every obstacle off the roads and the spawn bays clear', () => {
    const half = cityMap.roadWidth / 2;
    for (const prop of cityMap.props) {
      for (const road of cityMap.roadCenters) {
        expect(Math.abs(prop.x - road)).toBeGreaterThanOrEqual(
          half + Math.min(prop.width, prop.depth) / 2
        );
        expect(Math.abs(prop.z - road)).toBeGreaterThanOrEqual(
          half + Math.min(prop.width, prop.depth) / 2
        );
      }
    }
    const collision = mapCollision(cityMap.limit, [...cityMap.buildings, ...cityMap.props]);
    const blocked = (x: number, z: number) => collision(x, z) > 0;
    for (let index = 0; index < 16; index++) {
      expect(blocked(bay(index).x, bay(index).z)).toBe(false);
    }
    // The middle of every road is free to drive along.
    for (const road of cityMap.roadCenters) {
      for (let t = -cityMap.limit + carRadius + 0.1; t < cityMap.limit - carRadius; t += 1) {
        expect(blocked(road, t)).toBe(false);
        expect(blocked(t, road)).toBe(false);
      }
    }
  });

  it('keeps every building from hiding more than the near half of the street north of it', () => {
    const half = cityMap.roadWidth / 2;
    for (const building of cityMap.buildings) {
      const north = building.z - building.depth / 2;
      const road = Math.max(...cityMap.roadCenters.filter(axis => axis < north));
      const gap = north - (road + half);
      for (const mass of massing(building)) {
        const intoRoad = hiddenBehind(mass.height) - mass.north - gap;
        expect(intoRoad, `${building.kind} at ${building.x}, ${building.z}`).toBeLessThanOrEqual(
          half / 2
        );
      }
    }
  });

  it('gives every one of the 16 cars its own paint, the same for everyone', () => {
    expect(new Set(carPaints).size).toBe(16);
    expect(carPaint(3, 99)).toBe(carPaints[3]);
    expect(carPaint(undefined, 17)).toBe(carPaints[1]);
  });

  it('builds a taxi centred on its footprint', () => {
    const mesh = taxiMesh(0xf2b632);
    const xs = mesh.positions.filter((_, i) => i % 3 === 0);
    const ys = mesh.positions.filter((_, i) => i % 3 === 1);
    expect(Math.min(...xs)).toBeCloseTo(-Math.max(...xs));
    expect(Math.min(...ys)).toBeCloseTo(0, 2);
  });
});
