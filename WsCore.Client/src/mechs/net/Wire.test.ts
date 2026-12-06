import { describe, expect, it } from 'vitest';
import {
  angleOf,
  angleToU16,
  Down,
  readData,
  readFrame,
  WeaponKind,
  writeHello,
  writeInput,
} from './Wire';

const hex = (text: string) => new Uint8Array(text.match(/../g)!.map(b => parseInt(b, 16)));
const toHex = (bytes: Uint8Array) =>
  [...bytes].map(b => b.toString(16).padStart(2, '0').toUpperCase()).join('');

describe('the mechs wire (samples of MechWireTests)', () => {
  it('writes input steps the server reads', () => {
    const bytes = writeInput([
      { seq: 5, moveX: 127, moveZ: -127, aim: Math.PI / 2, buttons: 3 },
      { seq: 6, moveX: 0, moveZ: 0, aim: angleOf(0xffff), buttons: 1 },
    ]);
    expect(toHex(bytes)).toBe('010205007F8100400306000000FFFF01');
    expect([...writeHello(2)]).toEqual([2, 2]);
    expect(angleToU16(-Math.PI / 2)).toBe(0xc000);
  });

  it('reads the welcome and the roster', () => {
    expect(readData(new Uint8Array([1, 3, 0, 2, 0]))).toEqual({
      type: Down.Welcome,
      mechId: 3,
      watching: 0,
      matchNo: 2,
    });
    expect(readData(hex('0201000101010500020001002C01000006D090D0BDD18F'))).toEqual({
      type: Down.Roster,
      matchNo: 1,
      mechs: [
        { id: 1, kind: 1, color: 5, bot: false, kills: 2, deaths: 1, damage: 300, name: 'Аня' },
      ],
    });
  });

  it('reads a frame', () => {
    const frame = readFrame(
      hex(
        '01000000000000000000B80B0F0101010E600070FF10FE8000406B0301020A2800010007000240FF20010080'
      )
    )!;
    expect(frame.phase).toBe(0);
    expect(frame.phaseLeft).toBe(300);
    expect(frame.kits).toBe(0b1111);
    expect(frame.mechs).toHaveLength(1);
    const m = frame.mechs[0];
    expect([m.id, m.kind, m.flags, m.x, m.z, m.vx, m.vz, m.hp, m.ack]).toEqual([
      1, 1, 0b1110, 1.5, -2.25, 4, -0.5, 875, 513,
    ]);
    expect(m.legs).toBeCloseTo(Math.PI, 5);
    expect(m.torso).toBeCloseTo(Math.PI / 2, 5);
    expect([m.abilityTime, m.abilityCooldown, m.respawnIn]).toEqual([0.5, 10, 0]);
    expect(frame.shots).toEqual([
      { id: 7, kind: WeaponKind.Rockets, x: -3, z: 4.5, angle: Math.PI },
    ]);
  });

  it('refuses what is cut short or unknown', () => {
    expect(readFrame(new Uint8Array([1, 0, 0]))).toBeNull();
    expect(readFrame(new Uint8Array([2]))).toBeNull();
    expect(readData(new Uint8Array([2, 1]))).toBeNull();
    expect(readData(new Uint8Array([99]))).toBeNull();
  });
});
