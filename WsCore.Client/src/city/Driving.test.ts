import { describe, expect, it } from 'vitest';
import carRules from '../../../WsServer/WsServer/Games/City/Cars.json';
import { DriveKey } from './net/Wire';
import {
  carSpecs,
  impactDamage,
  mapCollision,
  PredictedCar,
  simStep,
  slideKeep,
  stepCar,
  topSpeed,
  velocity,
  bodyDepth,
  bodyRadius,
  bodyReach,
  type CarState,
  type Collision,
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
    // The body's nose (reach + radius ahead of the middle) stops at the box's face.
    expect(car.x).toBeLessThan(8 - bodyReach - bodyRadius + 0.01);
    expect(Math.abs(car.speed)).toBeLessThan(0.5);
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
    expect(local.state).toEqual({ x: 40, z: -5, heading: 1, speed: 3, slip: 0 });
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

    it('drives the shared sample to where the server does (CityGameplayTests)', () => {
      const car = start();
      for (let i = 0; i < 112; i++) {
        const keys =
          i < 60
            ? DriveKey.Forward
            : i < 75
              ? DriveKey.Forward | DriveKey.Right
              : i < 85
                ? DriveKey.Forward | DriveKey.Right | DriveKey.Handbrake
                : DriveKey.Forward | DriveKey.Left;
        stepCar(car, keys, simStep, open);
      }
      // A flick of the handbrake, then counter-steered: still sliding right at 2.9 at 30.7 ahead.
      expect(car.x).toBeCloseTo(72.0796, 1);
      expect(car.z).toBeCloseTo(32.4596, 1);
      expect(car.heading).toBeCloseTo(1.8414, 2);
      expect(car.speed).toBeCloseTo(30.7346, 1);
      expect(car.slip).toBeCloseTo(2.92108, 1);
    });

    const atSpeed = (speed: number) => {
      const car = start();
      for (let i = 0; i < 400 && car.speed < speed; i++)
        stepCar(car, DriveKey.Forward, simStep, open);
      return car;
    };

    it('grips in a sharp turn at moderate speed, slides out of one at full speed', () => {
      let car = atSpeed(25);
      let most = 0;
      for (let i = 0; i < 60; i++) {
        stepCar(car, DriveKey.Reverse | DriveKey.Right, simStep, open);
        most = Math.max(most, Math.abs(car.slip ?? 0));
      }
      expect(most).toBeLessThan(1);
      car = atSpeed(31);
      for (let i = 0; i < 12; i++) stepCar(car, DriveKey.Forward | DriveKey.Right, simStep, open);
      expect(Math.abs(car.slip ?? 0)).toBeGreaterThan(1);
      expect(Math.abs(car.slip ?? 0)).toBeLessThan(carRules.grip.breakaway);
      for (let i = 0; i < 30; i++) stepCar(car, DriveKey.Forward | DriveKey.Right, simStep, open);
      expect(car.slip).toBeLessThan(-carRules.grip.breakaway);
      for (let i = 0; i < 90; i++) stepCar(car, DriveKey.Forward, simStep, open);
      expect(Math.abs(car.slip ?? 0)).toBeLessThan(0.5);
    });

    it('throws the car into a drift with the handbrake', () => {
      const car = atSpeed(20);
      for (let i = 0; i < 15; i++)
        stepCar(car, DriveKey.Forward | DriveKey.Right | DriveKey.Handbrake, simStep, open);
      expect(car.slip).toBeLessThan(-carRules.grip.breakaway);
    });

    it('stops as hard with the handbrake as with the brake; a handbrake turn does not slide on', () => {
      const stop = (keys: number) => {
        const car: CarState = { x: 0, z: 0, heading: 0, speed: 31 };
        for (let i = 0; i < 400 && velocity(car) > 0.5; i++) stepCar(car, keys, simStep, open);
        return { distance: Math.hypot(car.x, car.z), turned: Math.abs(car.heading) };
      };
      const brake = stop(DriveKey.Reverse).distance;
      const handbrake = stop(DriveKey.Handbrake).distance;
      expect(handbrake).toBeLessThan(brake * 1.15);
      const swing = stop(DriveKey.Handbrake | DriveKey.Right);
      expect(swing.distance).toBeLessThan(handbrake);
      expect(swing.turned).toBeGreaterThan(1.2);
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
        // The body turns, the motion keeps its way: a little of the speed goes sideways.
        const turned = -carRules.handbrake.turn * simStep;
        expect(braking.heading).toBeCloseTo(turned);
        expect(velocity(braking)).toBeCloseTo(20 - carRules.handbrake.deceleration * simStep, 1);
        expect(braking.slip).toBeGreaterThan(0);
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
      expect(impact).toBeCloseTo(before + 23 * simStep, 1);
      expect(velocity(car)).toBeLessThan(0.5);
      expect(stepCar(start(), DriveKey.Forward, simStep, open)).toBe(0);
    });

    it('leads a car that glances off a wall along it, and stops one that hits it head-on', () => {
      // A wall along x = 10 (the car's side of it is x < 10), as a round car of 1.65 meets it.
      const wall: Collision = x => x + 1.65 - 10;
      // The body just clear of it.
      const atWall = (heading: number): CarState => ({
        x: 10 - bodyRadius - Math.abs(Math.sin(heading)) * bodyReach - 0.01,
        z: 0,
        heading,
        speed: 20,
      });
      const car = atWall(0.3);
      const impact = stepCar(car, DriveKey.Forward, simStep, wall);
      expect(velocity(car)).toBeGreaterThan(18);
      expect(car.heading).toBeLessThan(0.3);
      expect(car.z).toBeLessThan(0);
      expect(impact).toBeLessThan(6);
      for (let i = 0; i < 30; i++) stepCar(car, DriveKey.Forward, simStep, wall);
      expect(velocity(car)).toBeGreaterThan(18);
      expect(Math.abs(car.heading)).toBeLessThan(0.05);
      expect(
        bodyDepth(wall, car.x, car.z, Math.sin(car.heading), Math.cos(car.heading))
      ).toBeLessThanOrEqual(0.001);
      const head = atWall(Math.PI / 2);
      expect(stepCar(head, DriveKey.Forward, simStep, wall)).toBeGreaterThan(19);
      expect(velocity(head)).toBeLessThan(0.5);
    });

    it('passes close by a post and slides round one it clips', () => {
      // A lamp post at the origin, 0.15 in from a round car of 1.65.
      const post: Collision = (x, z) => 1.65 + 0.15 - Math.hypot(x, z);
      // 1.4 to its side: the old round body caught it, the car's own width clears it.
      let car: CarState = { x: 1.4, z: 10, heading: 0, speed: 20 };
      for (let i = 0; i < 40; i++) expect(stepCar(car, DriveKey.Forward, simStep, post)).toBe(0);
      expect(car.z).toBeLessThan(-10);
      // Clipped 0.8 off the middle: pushed round it, the car drives on.
      car = { x: 0.8, z: 10, heading: 0, speed: 20 };
      for (let i = 0; i < 40; i++) stepCar(car, DriveKey.Forward, simStep, post);
      expect(car.z).toBeLessThan(-8);
      expect(velocity(car)).toBeGreaterThan(12);
    });

    it('slides along a wall met at a steeper angle, losing speed', () => {
      const wall = mapCollision(63, [{ x: 10, z: 0, width: 4, depth: 400 }]);
      // 0.8 rad off the wall: more into it than a glance, still mostly along it on one axis.
      const car: CarState = {
        x: 8 - bodyRadius - Math.sin(0.8) * bodyReach - 0.01,
        z: 0,
        heading: 0.8,
        speed: 20,
      };
      const impact = stepCar(car, 0, simStep, wall);
      expect(impact).toBeGreaterThan(0);
      expect(velocity(car)).toBeLessThan(20 * slideKeep + 0.01);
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
