import { describe, expect, it } from 'vitest';
import { newBody, stepMech } from '../Motion';
import { mechSpec, MechKind } from '../Rules';
import { PredictedMech } from './Prediction';
import type { MechState } from './Wire';

const dt = 0.033;
const state = (
  body: ReturnType<typeof newBody>,
  ack: number,
  kind = MechKind.Guard
): MechState => ({
  id: 1,
  kind,
  flags: 0,
  x: body.x,
  z: body.z,
  vx: body.vx,
  vz: body.vz,
  legs: 0,
  torso: 0,
  hp: 1000,
  ack,
  abilityTime: body.abilityTime,
  abilityCooldown: body.abilityCooldown,
  respawnIn: 0,
});

describe('PredictedMech', () => {
  it('replays the steps the server has not applied yet and ends where the server will', () => {
    const server = newBody(0, -32);
    const own = new PredictedMech();
    own.kind = MechKind.Guard;
    own.reconcile(state(server, 0), true, dt);

    // 10 steps sent; the server has applied 6 when its frame comes back.
    for (let i = 0; i < 10; i++) own.step(1, i < 5 ? 0 : 1, false, true, dt);
    for (let i = 0; i < 6; i++)
      stepMech(server, 1, i < 5 ? 0 : 1, false, true, mechSpec(MechKind.Guard), dt);
    const before = { x: own.x, z: own.z };
    own.reconcile(state(server, 6), true, dt);
    expect(own.body.x).toBeCloseTo(before.x, 5);
    expect(own.body.z).toBeCloseTo(before.z, 5);
    expect(own.offsetX).toBeCloseTo(0, 5);
  });

  it('turns a disagreement into a fading offset, and snaps a big one', () => {
    const own = new PredictedMech();
    own.reconcile(state(newBody(0, -32), 0), true, dt);
    own.step(1, 0, false, true, dt);
    const shown = own.x;
    own.reconcile(state(newBody(1, -32), 1), true, dt); // the server says it is a unit away
    expect(own.x).toBeCloseTo(shown, 5);
    own.fade(1);
    expect(own.x).toBeCloseTo(1, 2);

    own.reconcile(state(newBody(30, 30), 1), true, dt); // a respawn
    expect([own.x, own.z]).toEqual([30, 30]);
  });

  it('numbers steps across the 16-bit wrap', () => {
    const own = new PredictedMech();
    own.reconcile(state(newBody(0, -32), 0), true, dt);
    for (let i = 0; i < 70000; i++) own.step(0, 0, false, true, dt);
    const last = own.recent(1)[0].seq;
    expect(last).toBe(70000 & 0xffff);
    own.reconcile(state(newBody(0, -32), (last - 2) & 0xffff), true, dt);
    expect(own.recent(10)).toHaveLength(2);
  });
});
