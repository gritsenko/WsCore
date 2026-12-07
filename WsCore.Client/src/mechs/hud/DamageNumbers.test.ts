import { describe, expect, it } from 'vitest';
import { DamageNumbers, lifeMs, mergeMs, numberMotion } from './DamageNumbers';

describe('DamageNumbers', () => {
  it('adds quick hits on one mech into one number, apart from other mechs and kinds', () => {
    const numbers = new DamageNumbers(null);
    const a = numbers.add(5, 'mine', 16, 0, 0, 0, 1000);
    expect(numbers.add(5, 'mine', 16, 1, 0, 1, 1100)).toBe(a);
    expect(a.value).toBe(32);
    expect(a.bumped).toBe(1100);
    expect(numbers.add(6, 'mine', 16, 0, 0, 0, 1100)).not.toBe(a);
    expect(numbers.add(5, 'taken', 16, 0, 0, 0, 1100)).not.toBe(a);
    // A pause longer than the merge window: a new number.
    expect(numbers.add(5, 'mine', 16, 0, 0, 0, 1100 + mergeMs + 1)).not.toBe(a);
    expect(numbers.live).toHaveLength(4);
  });

  it('starts a new number once the old one is half way through its flight', () => {
    const numbers = new DamageNumbers(null);
    const a = numbers.add(5, 'mine', 16, 0, 0, 0, 0);
    let now = 0;
    while (now < lifeMs / 2) {
      now += mergeMs - 50;
      numbers.add(5, 'mine', 16, 0, 0, 0, now);
    }
    expect(numbers.live.length).toBe(2);
    expect(numbers.live[1]).not.toBe(a);
  });

  it('drops numbers at the end of their life', () => {
    const numbers = new DamageNumbers(null);
    numbers.add(5, 'mine', 16, 0, 0, 0, 0);
    numbers.update(lifeMs - 1, 2, () => ({ x: 0, y: 0 }));
    expect(numbers.live).toHaveLength(1);
    numbers.update(lifeMs, 2, () => ({ x: 0, y: 0 }));
    expect(numbers.live).toHaveLength(0);
  });

  it('pops, rises, then fades in steps', () => {
    const start = numberMotion(0, 0, 1);
    expect(start.scale).toBe(1.5);
    expect(start.dy).toBeCloseTo(0);
    const mid = numberMotion(lifeMs / 2, lifeMs / 2, 1);
    expect(mid.scale).toBe(1);
    expect(mid.dy).toBeLessThan(-10);
    expect(mid.dx).toBeGreaterThan(0);
    expect(mid.opacity).toBe(1);
    const late = numberMotion(lifeMs * 0.9, lifeMs * 0.9, -1);
    expect([1 / 3, 2 / 3]).toContain(late.opacity);
    expect(late.dx).toBeLessThan(0);
  });
});
