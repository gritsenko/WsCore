import { describe, expect, it } from 'vitest';
import { maxPitch, maxRoll, Suspension } from './Suspension';

const frame = 1 / 60;

describe('city car suspension', () => {
  it('leans out of a turn: a right turn puts the left side down, a left one the right', () => {
    const right = new Suspension();
    const left = new Suspension();
    let heading = 0;
    for (let i = 0; i < 60; i++) {
      heading += 2 * frame;
      right.update(heading, 25, frame);
      left.update(-heading, 25, frame);
    }
    expect(right.roll).toBeGreaterThan(0.05);
    expect(left.roll).toBeLessThan(-0.05);
    expect(Math.abs(right.roll)).toBeLessThanOrEqual(maxRoll * 1.2);
  });

  it('squats under throttle, dives under the brake, and settles when steady', () => {
    const car = new Suspension();
    let speed = 0;
    for (let i = 0; i < 20; i++) car.update(0, (speed += 25 * frame), frame);
    expect(car.pitch).toBeGreaterThan(0.02);
    for (let i = 0; i < 20; i++) car.update(0, (speed -= 30 * frame), frame);
    expect(car.pitch).toBeLessThan(-0.02);
    for (let i = 0; i < 180; i++) car.update(0, speed, frame);
    expect(Math.abs(car.pitch)).toBeLessThan(0.005);
    expect(Math.abs(car.roll)).toBeLessThan(0.005);
    expect(maxPitch).toBeLessThan(maxRoll);
  });

  it('takes a jump of the heading (a snap) for nothing', () => {
    const car = new Suspension();
    car.update(0, 20, frame);
    car.update(Math.PI, 20, frame);
    expect(car.roll).toBe(0);
  });
});
