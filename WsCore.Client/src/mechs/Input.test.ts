import { describe, expect, it } from 'vitest';
import { stickDeadZone, stickVector } from './Input';

describe('stickVector', () => {
  it('turns a thumb offset into −1..1 with y up, cut to the circle', () => {
    expect(stickVector(30, 0, 60)).toEqual({ x: 0.5, y: -0, length: 0.5 });
    const up = stickVector(0, -120, 60);
    expect([up.x, up.y, up.length]).toEqual([0, 1, 1]);
    const corner = stickVector(60, 60, 60);
    expect(Math.hypot(corner.x, corner.y)).toBeCloseTo(1, 5);
  });

  it('ignores a resting thumb inside the dead zone', () => {
    expect(stickVector(60 * stickDeadZone * 0.9, 0, 60)).toEqual({ x: 0, y: 0, length: 0 });
    expect(stickVector(1, 0, 60, 0).length).toBeCloseTo(1 / 60, 5);
  });
});
