import { describe, expect, it } from 'vitest';
import { newBody, resolve, stepMech, turnTowards } from './Motion';
import { arena, mechSpec, MechKind } from './Rules';

describe('stepMech', () => {
  it('ends where the server sample ends (MechArenaTests)', () => {
    const body = newBody(-8, -32);
    const spec = mechSpec(MechKind.Wasp);
    for (let i = 0; i < 60; i++) {
      const [mx, mz] = i < 20 ? [1, 0] : i < 30 ? [0.7, 0.7] : [0, 1];
      stepMech(body, mx, mz, i === 22, true, spec, 0.033, arena);
    }
    expect(body.x).toBeCloseTo(9.2984, 3);
    expect(body.z).toBeCloseTo(-25.5975, 3);
    expect(body.vx).toBeCloseTo(1.334, 3);
    expect(body.vz).toBeCloseTo(7.3893, 3);
    expect(body.abilityCooldown).toBeCloseTo(4.779, 3);
  });

  it('does not move a mech that cannot act, and stays inside the arena', () => {
    const body = newBody(0, -32);
    stepMech(body, 1, 0, true, false, mechSpec(MechKind.Guard), 0.033);
    expect([body.x, body.vx, body.abilityCooldown]).toEqual([0, 0, 0]);
    expect(resolve(arena, 100, 0, 1).x).toBe(arena.limit - 1);
  });
});

describe('turnTowards', () => {
  it('takes the short way round and stops on the target', () => {
    expect(turnTowards(3, -3, 0.1)).toBeCloseTo(3.1, 5);
    expect(turnTowards(0, 0.05, 0.1)).toBeCloseTo(0.05, 5);
  });
});
