import { describe, expect, it } from 'vitest';
import { DriveKey } from './CityBridge';
import { mapCollision, PredictedCar, simStep, stepCar, type CarState } from './Driving';

const open = () => -Infinity;
const start = (): CarState => ({ x: 0, z: 0, heading: Math.PI / 2, speed: 0 });

/** Keys pressed over time: forward, then a long right turn, then coasting. */
const keysAt = (t: number) =>
  t < 1.5 ? DriveKey.Forward : t < 3 ? DriveKey.Forward | DriveKey.Right : 0;

describe('city driving', () => {
  it('accelerates toward top speed and turns only while moving', () => {
    const car = start();
    stepCar(car, DriveKey.Right, simStep, open);
    expect(car.heading).toBe(Math.PI / 2);
    for (let i = 0; i < 200; i++) stepCar(car, DriveKey.Forward, simStep, open);
    expect(car.speed).toBeCloseTo(31);
    expect(car.x).toBeGreaterThan(100);
  });

  it('stops at the district limit and at buildings', () => {
    const collision = mapCollision(63, [{ x: 10, z: 0, width: 4, depth: 4 }]);
    expect(collision(70, 0)).toBeGreaterThan(0);
    expect(collision(7, 0)).toBeGreaterThan(0);
    expect(collision(0, 0)).toBeLessThanOrEqual(0);
    const car = start();
    for (let i = 0; i < 100; i++) stepCar(car, DriveKey.Forward, simStep, collision);
    expect(car.x).toBeLessThan(8.35);
    expect(car.speed).toBe(0);
  });

  it('backs out of an obstacle it was pushed into, but never drives deeper', () => {
    // A lamp post, and a car whose correction left it overlapping the post a little.
    const collision = mapCollision(63, [{ x: 2, z: 0, width: 0.5, depth: 0.5 }]);
    const car: CarState = { x: 0.3, z: 0, heading: Math.PI / 2, speed: 0 };
    expect(collision(car.x, car.z)).toBeGreaterThan(0);
    for (let i = 0; i < 10; i++) stepCar(car, DriveKey.Forward, simStep, collision);
    expect(car.x).toBe(0.3);
    for (let i = 0; i < 10; i++) stepCar(car, DriveKey.Reverse, simStep, collision);
    expect(car.x).toBeLessThan(0.3);
    expect(collision(car.x, car.z)).toBeLessThanOrEqual(0);
  });

  it('follows the server closely when both see the same keys late', () => {
    const latency = 0.12;
    const server = start();
    const local = new PredictedCar(start());
    const pose = start();
    const pending: { at: number; state: CarState }[] = [];
    let worst = 0;
    let previous = { ...pose };
    let biggestJump = 0;
    for (let frame = 1; frame < 300; frame++) {
      const t = frame / 60;
      // The server runs its ticks with keys pressed `latency / 2` ago and sends every 2nd.
      while ((pending.length + 1) * simStep <= t) {
        const serverTime = (pending.length + 1) * simStep;
        stepCar(server, keysAt(serverTime - latency / 2), simStep, open);
        pending.push({ at: serverTime + latency / 2, state: { ...server } });
      }
      for (const [i, snapshot] of pending.entries()) {
        if (i % 2 === 1 && snapshot.at <= t && snapshot.at > t - 1 / 60)
          local.reconcile(snapshot.state);
      }
      local.advance(1 / 60, keysAt(t), open);
      local.pose(pose);
      biggestJump = Math.max(biggestJump, Math.hypot(pose.x - previous.x, pose.z - previous.z));
      previous = { ...pose };
      const truth = pending.filter(s => s.at - latency <= t).pop()?.state;
      if (truth && t > 0.5) worst = Math.max(worst, Math.hypot(truth.x - pose.x, truth.z - pose.z));
    }
    expect(worst).toBeLessThan(1.5);
    // At 31 u/s one 60 Hz frame is ~0.52; a correction never adds a visible jump on top.
    expect(biggestJump).toBeLessThan(0.75);
  });

  it('gives way to the server when it stopped the car', () => {
    const local = new PredictedCar(start());
    for (let i = 0; i < 60; i++) local.advance(simStep, DriveKey.Forward, open);
    const wall: CarState = { x: 3, z: 0, heading: Math.PI / 2, speed: 0 };
    for (let i = 0; i < 30; i++) {
      local.advance(simStep * 2, 0, open);
      local.reconcile(wall);
    }
    expect(Math.abs(local.state.x - 3)).toBeLessThan(0.5);
  });

  it('jumps to the server when far apart', () => {
    const local = new PredictedCar(start());
    local.reconcile({ x: 40, z: -5, heading: 1, speed: 3 });
    expect(local.state).toEqual({ x: 40, z: -5, heading: 1, speed: 3 });
  });
});
