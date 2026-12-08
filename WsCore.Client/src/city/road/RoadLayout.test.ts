import { describe, expect, it } from 'vitest';
import { carSpec, simStep, stepCar, type CarState } from '../Driving';
import { DriveKey } from '../net/Wire';
import { loadedSpec, speedZoom } from './RoadLab';
import {
  asphalt,
  Cell,
  Corridor,
  Field,
  makeHighway,
  makeRuins,
  RoadFrame,
  rubble,
} from './RoadLayout';

describe('the highway', () => {
  const road = makeHighway(1);
  const corridor = new Corridor(road);

  it('is the same for the same seed and about as long as asked', () => {
    expect(makeHighway(1).centre).toEqual(road.centre);
    expect(makeHighway(2).centre).not.toEqual(road.centre);
    expect(Math.abs(road.length - 2100)).toBeLessThan(3);
  });

  it('can be driven from the start to the finish on the westbound side', () => {
    // The broken span closes the eastbound side: the way round is over the centre line.
    for (let s = road.start; s <= road.finish; s += 1) {
      const p = corridor.point(s, -5);
      expect(corridor.depth(p.x, p.z)).toBeLessThanOrEqual(0);
    }
  });

  it('is closed at both ends and at its walls', () => {
    const before = corridor.point(0, 0);
    const behind = { x: before.x - (road.halfWidth + 1), z: before.z };
    expect(corridor.depth(behind.x, behind.z)).toBeGreaterThan(0);
    const wall = corridor.point(1000, road.halfWidth);
    expect(corridor.depth(wall.x, wall.z)).toBeGreaterThan(0);
  });

  it('keeps its traffic dummies clear of walls and wrecks', () => {
    for (const lane of road.lanes)
      for (let t = 0; t < 200; t += 0.7) {
        const p = corridor.dummy(lane, 20, 0, t);
        expect(corridor.depth(p.x, p.z)).toBeLessThanOrEqual(0.05);
      }
  });
});

describe('the ruins', () => {
  const ruins = makeRuins(1);
  const field = new Field(ruins);
  const open = (cx: number, cz: number) => ruins.cells[cx + cz * ruins.nx] !== Cell.Solid;

  it('is the same for the same seed', () => {
    expect(makeRuins(1).cells).toEqual(ruins.cells);
  });

  it('can be crossed from the start to the finish', () => {
    const reach = field.reach(ruins.start, open);
    const fx = Math.floor(ruins.finish / ruins.cell) + 1;
    let reached = false;
    for (let cz = 0; cz < ruins.nz; cz++) if (reach[fx + cz * ruins.nx] >= 0) reached = true;
    expect(reached).toBe(true);
    for (const end of ruins.deadEnds) {
      const cx = Math.floor(end.x / ruins.cell);
      const cz = Math.floor((end.z + ruins.width / 2) / ruins.cell);
      expect(reach[cx + cz * ruins.nx]).toBeGreaterThanOrEqual(0);
    }
  });

  it('lets a car stand in the middle of every open cell', () => {
    for (let cz = 0; cz < ruins.nz; cz++)
      for (let cx = 0; cx < ruins.nx; cx++) {
        if (!open(cx, cz)) continue;
        const c = field.centre(cx, cz);
        expect(field.depth(c.x, c.z)).toBeLessThanOrEqual(0);
      }
  });

  it('has a narrow tunnel and loose rubble off the tracks', () => {
    let tunnel = 0;
    let loose = 0;
    for (const cell of ruins.cells) {
      if (cell === Cell.Tunnel) tunnel++;
      if (cell === Cell.Rubble) loose++;
    }
    expect(tunnel).toBe(60); // 30 columns × 2 cells
    expect(loose).toBeGreaterThan(500);
    expect(field.surface(ruins.start.x, ruins.start.z)).toBe(asphalt);
  });
});

describe('the road frame', () => {
  it('turns the layout to run north and back', () => {
    const frame = new RoadFrame('north');
    expect(frame.toWorld(100, 5)).toEqual({ x: 5, z: -100 });
    expect(frame.toLocal(5, -100)).toEqual({ x: 100, z: 5 });
    // Along the layout (local heading π/2) is up the screen (world heading 0).
    expect(frame.heading(Math.PI / 2)).toBeCloseTo(0);
    expect(new RoadFrame('east').toWorld(3, 4)).toEqual({ x: 3, z: 4 });
  });
});

describe('the experiment’s knobs', () => {
  it('steps the zoom by speed with some hysteresis', () => {
    expect(speedZoom(0, 20)).toBe(0);
    expect(speedZoom(0, 23)).toBe(1);
    expect(speedZoom(1, 20)).toBe(1);
    expect(speedZoom(1, 29)).toBe(2);
    expect(speedZoom(2, 25)).toBe(2);
    expect(speedZoom(2, 23)).toBe(1);
    expect(speedZoom(1, 16)).toBe(0);
  });

  it('slows a loaded car and a car on rubble', () => {
    const drive = (surface = asphalt, load = 0) => {
      const car: CarState = { x: 0, z: 0, heading: Math.PI / 2, speed: 0, slip: 0 };
      const spec = loadedSpec(carSpec(0), load);
      let seconds = 0;
      while (car.speed < 25 && seconds < 20) {
        stepCar(car, DriveKey.Forward, simStep, () => -1, spec, 0, surface);
        seconds += simStep;
      }
      for (let i = 0; i < 300; i++)
        stepCar(car, DriveKey.Forward, simStep, () => -1, spec, 0, surface);
      return { seconds, top: car.speed };
    };
    const plain = drive();
    expect(plain.top).toBeCloseTo(carSpec(0).maxSpeed, 1);
    expect(drive(rubble).top).toBeCloseTo(carSpec(0).maxSpeed * rubble.speed, 1);
    expect(drive(asphalt, 8).seconds).toBeGreaterThan(plain.seconds * 1.3);
  });
});
