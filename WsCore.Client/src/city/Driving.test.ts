import { describe, expect, it } from 'vitest';
import { DriveKey } from './CityBridge';
import {
  carSpecs,
  impactDamage,
  mapCollision,
  PredictedCar,
  simStep,
  slideKeep,
  stepCar,
  topSpeed,
  type CarState,
} from './Driving';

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

  describe('cars and damage', () => {
    const [taxi, van, sports] = carSpecs;
    const topOf = (spec = taxi, damage = 0, keys = DriveKey.Forward) => {
      const car = start();
      for (let i = 0; i < 400; i++) stepCar(car, keys, simStep, open, spec, damage);
      return car.speed;
    };

    it('drives the taxi by default, exactly as before the other cars came', () => {
      const plain = start();
      const explicit = start();
      for (let i = 0; i < 120; i++) {
        const keys = keysAt(i * simStep);
        stepCar(plain, keys, simStep, open);
        stepCar(explicit, keys, simStep, open, taxi, 0);
      }
      expect(plain).toEqual(explicit);
      expect(taxi).toMatchObject({ maxSpeed: 31, reverseSpeed: 12, acceleration: 23, turn: 2.15 });
    });

    it('gives each car its own top speed, reverse, acceleration and turning', () => {
      expect(topOf(van)).toBeCloseTo(28);
      expect(topOf(sports)).toBeCloseTo(38);
      expect(topOf(sports, 0, DriveKey.Reverse)).toBeCloseTo(-14);
      // One step from a standstill gains acceleration × dt.
      const car = start();
      stepCar(car, DriveKey.Forward, simStep, open, sports);
      expect(car.speed).toBeCloseTo(34 * simStep);
      // At full grip a step turns by the car's rate.
      const turning: CarState = { x: 0, z: 0, heading: 0, speed: 20 };
      stepCar(turning, DriveKey.Forward | DriveKey.Right, simStep, open, van);
      expect(turning.heading).toBeCloseTo(1.95 * simStep);
    });

    it('shares the handbrake and coasting between the cars', () => {
      for (const spec of carSpecs) {
        const braking: CarState = { x: 0, z: 0, heading: 0, speed: 20 };
        stepCar(
          braking,
          DriveKey.Forward | DriveKey.Handbrake | DriveKey.Left,
          simStep,
          open,
          spec
        );
        expect(braking.speed).toBeCloseTo(20 - 31 * simStep);
        expect(braking.heading).toBeCloseTo(-3.2 * simStep);
        const coasting: CarState = { x: 0, z: 0, heading: 0, speed: 20 };
        stepCar(coasting, 0, simStep, open, spec);
        expect(coasting.speed).toBeCloseTo(20 - 8 * simStep);
      }
    });

    it('slows a damaged car and leaves a wreck crawling', () => {
      expect(topSpeed(taxi, 50)).toBeCloseTo(31 * 0.8);
      expect(topOf(taxi, 50)).toBeCloseTo(24.8);
      expect(topOf(sports, 99)).toBeCloseTo(38 * (1 - 0.4 * 0.99));
      expect(topOf(sports, 100)).toBeCloseTo(6);
      // Reverse is never faster than forward.
      expect(topOf(taxi, 100, DriveKey.Reverse)).toBeCloseTo(-6);
      expect(topOf(taxi, 50, DriveKey.Reverse)).toBeCloseTo(-12);
    });

    it('reports the impact: nothing for a free move, the whole speed for a stop', () => {
      const wall = mapCollision(63, [{ x: 10, z: 0, width: 4, depth: 40 }]);
      const car = start();
      let impact = 0;
      let before = 0;
      for (let i = 0; i < 100 && impact === 0; i++) {
        before = car.speed;
        impact = stepCar(car, DriveKey.Forward, simStep, wall);
      }
      // The speed is updated before the move is tried: that is the speed of the hit.
      expect(impact).toBeCloseTo(before + 23 * simStep);
      expect(car.speed).toBe(0);
      expect(stepCar(start(), DriveKey.Forward, simStep, open)).toBe(0);
    });

    it('reports the speed lost when the car slides along a wall', () => {
      const wall = mapCollision(63, [{ x: 10, z: 0, width: 4, depth: 400 }]);
      // Heading mostly along the wall (-z), a little into it.
      const car: CarState = { x: 8 - 1.65 - 0.01, z: 0, heading: 0.3, speed: 20 };
      const impact = stepCar(car, 0, simStep, wall);
      const v = 20 - 8 * simStep;
      expect(impact).toBeCloseTo(v * (1 - slideKeep));
      expect(car.speed).toBeCloseTo(v * slideKeep);
      expect(car.z).toBeLessThan(0);
    });

    it('turns an impact into whole percent of damage, by the durability of the car', () => {
      expect(impactDamage(6)).toBe(0);
      expect(impactDamage(11)).toBe(6); // (11 − 6) × 1.2
      expect(impactDamage(11, van)).toBe(3); // ÷ 1.8
      expect(impactDamage(11, sports)).toBe(7); // ÷ 0.8
      expect(impactDamage(38, sports)).toBe(18); // capped
    });

    it('predicts with the model and damage of the frame, in advance and in replay', () => {
      const local = new PredictedCar({ ...start(), model: 2, damage: 0 });
      for (let i = 0; i < 400; i++) local.advance(simStep, DriveKey.Forward, open);
      expect(local.state.speed).toBeCloseTo(38);
      // The server says the car is now half broken: the steps since are driven again so.
      local.reconcile({ ...local.state, model: 2, damage: 50 });
      for (let i = 0; i < 400; i++) local.advance(simStep, DriveKey.Forward, open);
      expect(local.state.speed).toBeCloseTo(38 * 0.8);
      // An older server sends neither: the car stays what it was.
      local.reconcile({ x: 0, z: 0, heading: 0, speed: 0 });
      for (let i = 0; i < 400; i++) local.advance(simStep, DriveKey.Forward, open);
      expect(local.state.speed).toBeCloseTo(38 * 0.8);
    });

    it('hands the local impact out once, and not for replays', () => {
      const wall = mapCollision(63, [{ x: 10, z: 0, width: 4, depth: 40 }]);
      const local = new PredictedCar(start());
      let hit = 0;
      for (let i = 0; i < 100 && hit === 0; i++) {
        local.advance(simStep, DriveKey.Forward, wall);
        hit = local.takeImpact();
      }
      expect(hit).toBeGreaterThan(6);
      expect(local.takeImpact()).toBe(0);
      local.reconcile({ ...local.state });
      expect(local.takeImpact()).toBe(0);
    });
  });
});
