import { describe, expect, it } from 'vitest';
import { footOffset, knockCurve, twoBone } from './MechRig';

/** Forward kinematics of the planar chain (root angle from the rest direction, then the middle). */
function end(upper: number, lower: number, root: number, middle: number): [number, number] {
  return [
    upper * Math.sin(root) + lower * Math.sin(root + middle),
    upper * Math.cos(root) + lower * Math.cos(root + middle),
  ];
}

describe('twoBone', () => {
  it('puts the end on the target, bending either way', () => {
    for (const back of [false, true]) {
      const [root, middle] = twoBone(1.5, 1.5, 2.2, 0.3, back);
      const [a, b] = end(1.5, 1.5, root, middle);
      expect(a).toBeCloseTo(2.2 * Math.sin(0.3), 5);
      expect(b).toBeCloseTo(2.2 * Math.cos(0.3), 5);
      expect(Math.sign(middle)).toBe(back ? 1 : -1);
    }
  });

  it('stretches straight towards a target out of reach', () => {
    const [root, middle] = twoBone(1, 1, 5, 0.4, false);
    expect(root).toBeCloseTo(0.4, 1);
    expect(Math.abs(middle)).toBeLessThan(0.1);
  });
});

describe('footOffset', () => {
  it('moves back on the ground for half a cycle, then forward in the air', () => {
    expect(footOffset(0, 2, 0.5)).toEqual({ along: 1, up: 0 });
    expect(footOffset(0.25, 2, 0.5)).toEqual({ along: 0, up: 0 });
    expect(footOffset(0.75, 2, 0.5).up).toBeCloseTo(0.5, 5);
    expect(footOffset(1, 2, 0.5).along).toBeCloseTo(1, 5);
    expect(footOffset(0.999, 2, 0.5).along).toBeCloseTo(1, 2);
  });
});

describe('knockCurve', () => {
  it('peaks at the amount soon after the hit and settles back', () => {
    expect(knockCurve(0, 0.3, 0)).toBe(0);
    expect(knockCurve(0, 0.3, 0.05)).toBeCloseTo(0.3);
    expect(knockCurve(0, 0.3, 0.5)).toBeLessThan(0.01);
    expect(knockCurve(0, 0.3, Infinity)).toBe(0);
  });

  it('carries on from an earlier knock without a jump', () => {
    expect(knockCurve(0.2, 0.3, 0)).toBeCloseTo(0.2);
    expect(knockCurve(0.2, 0, 0.4)).toBeLessThan(0.01);
  });
});
