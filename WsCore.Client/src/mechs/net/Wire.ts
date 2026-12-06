/**
 * Voxel Mechs' bytes inside the live channel — the server's Games/Mechs/MechWire.cs, the same
 * layout (little-endian). The sample bytes in Wire.test.ts are the server's MechWireTests.
 */

export const enum Up {
  Input = 1,
  Hello = 2,
  Choose = 3,
}
export const enum Down {
  Welcome = 1,
  Roster = 2,
  Effects = 3,
  MatchEnd = 5,
  MatchStart = 6,
}
export const frameMessage = 1;

export enum WeaponKind {
  Mg = 0,
  Plasma = 1,
  Rockets = 2,
}
/** Impact kinds beyond the weapons. */
export const impactShield = 10;
export const impactMech = 11;

export const enum Flag {
  Dead = 1,
  Protected = 2,
  Ability = 4,
  Firing = 8,
  Bot = 16,
}
export const enum Watching {
  None = 0,
  OtherTab = 1,
  Full = 2,
}
export const enum Button {
  Fire = 1,
  Ability = 2,
}
export enum Phase {
  Playing = 0,
  Results = 1,
}

const positionScale = 64;
const velocityScale = 4;
export const maxStepsPerInput = 4;

export const angleOf = (value: number): number => (value * Math.PI * 2) / 65536;
export function angleToU16(radians: number): number {
  let turns = radians / (Math.PI * 2);
  turns -= Math.floor(turns);
  return Math.round(turns * 65536) & 0xffff;
}

export interface InputStep {
  seq: number;
  /** −127..127 */
  moveX: number;
  moveZ: number;
  /** Radians. */
  aim: number;
  buttons: number;
}

export function writeInput(steps: readonly InputStep[]): Uint8Array {
  const out = new Uint8Array(2 + steps.length * 7);
  const view = new DataView(out.buffer);
  out[0] = Up.Input;
  out[1] = steps.length;
  steps.forEach((s, i) => {
    const at = 2 + i * 7;
    view.setUint16(at, s.seq & 0xffff, true);
    view.setInt8(at + 2, Math.max(-127, Math.min(127, Math.round(s.moveX))));
    view.setInt8(at + 3, Math.max(-127, Math.min(127, Math.round(s.moveZ))));
    view.setUint16(at + 4, angleToU16(s.aim), true);
    out[at + 6] = s.buttons & 3;
  });
  return out;
}

export const writeHello = (kind: number): Uint8Array => new Uint8Array([Up.Hello, kind]);
export const writeChoose = (kind: number): Uint8Array => new Uint8Array([Up.Choose, kind]);

export interface MechState {
  id: number;
  kind: number;
  flags: number;
  x: number;
  z: number;
  vx: number;
  vz: number;
  legs: number;
  torso: number;
  hp: number;
  ack: number;
  abilityTime: number;
  abilityCooldown: number;
  respawnIn: number;
}

export interface ShotState {
  id: number;
  kind: WeaponKind;
  x: number;
  z: number;
  /** Heading of flight, radians. */
  angle: number;
}

export interface Frame {
  serverTimeMs: number;
  phase: Phase;
  /** Seconds left of the match or the results. */
  phaseLeft: number;
  /** Bit i = kit i is there. */
  kits: number;
  mechs: MechState[];
  shots: ShotState[];
}

class Reader {
  private at = 0;
  private readonly view: DataView;
  constructor(private readonly bytes: Uint8Array) {
    this.view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  }
  get left(): number {
    return this.bytes.length - this.at;
  }
  need(n: number): void {
    if (this.left < n) throw new RangeError('short message');
  }
  u8(): number {
    this.need(1);
    return this.view.getUint8(this.at++);
  }
  i8(): number {
    this.need(1);
    return this.view.getInt8(this.at++);
  }
  u16(): number {
    this.need(2);
    const v = this.view.getUint16(this.at, true);
    this.at += 2;
    return v;
  }
  u32(): number {
    this.need(4);
    const v = this.view.getUint32(this.at, true);
    this.at += 4;
    return v;
  }
  f64(): number {
    this.need(8);
    const v = this.view.getFloat64(this.at, true);
    this.at += 8;
    return v;
  }
  pos(): number {
    this.need(2);
    const v = this.view.getInt16(this.at, true) / positionScale;
    this.at += 2;
    return v;
  }
  name(): string {
    const n = this.u8();
    this.need(n);
    const text = new TextDecoder().decode(this.bytes.subarray(this.at, this.at + n));
    this.at += n;
    return text;
  }
}

/** A frame (null if it is not one or is cut short). */
export function readFrame(bytes: Uint8Array): Frame | null {
  try {
    const r = new Reader(bytes);
    if (r.u8() !== frameMessage) return null;
    const serverTimeMs = r.f64();
    const phase = r.u8() as Phase;
    const phaseLeft = r.u16() / 10;
    const kits = r.u8();
    const mechs: MechState[] = [];
    for (let n = r.u8(); n > 0; n--) {
      mechs.push({
        id: r.u8(),
        kind: r.u8(),
        flags: r.u8(),
        x: r.pos(),
        z: r.pos(),
        vx: r.i8() / velocityScale,
        vz: r.i8() / velocityScale,
        legs: (r.u8() * Math.PI * 2) / 256,
        torso: angleOf(r.u16()),
        hp: r.u16(),
        ack: r.u16(),
        abilityTime: r.u8() / 20,
        abilityCooldown: r.u8() / 4,
        respawnIn: r.u8() / 10,
      });
    }
    const shots: ShotState[] = [];
    for (let n = r.u16(); n > 0; n--) {
      shots.push({ id: r.u16(), kind: r.u8(), x: r.pos(), z: r.pos(), angle: angleOf(r.u16()) });
    }
    return { serverTimeMs, phase, phaseLeft, kits, mechs, shots };
  } catch {
    return null;
  }
}

export interface RosterEntry {
  id: number;
  kind: number;
  color: number;
  bot: boolean;
  kills: number;
  deaths: number;
  damage: number;
  name: string;
}

export interface Hit {
  attacker: number;
  victim: number;
  damage: number;
  x: number;
  z: number;
}

export interface Impact {
  kind: number;
  x: number;
  z: number;
}

export type DataMessage =
  | { type: Down.Welcome; mechId: number; watching: Watching; matchNo: number }
  | { type: Down.Roster; matchNo: number; mechs: RosterEntry[] }
  | {
      type: Down.Effects;
      hits: Hit[];
      impacts: Impact[];
      kills: { killer: number; victim: number }[];
      pickups: number[];
    }
  | { type: Down.MatchEnd; resultsSeconds: number }
  | { type: Down.MatchStart; matchNo: number };

/** A reliable event (null if unknown or cut short). */
export function readData(bytes: Uint8Array): DataMessage | null {
  try {
    const r = new Reader(bytes);
    const type = r.u8();
    switch (type) {
      case Down.Welcome:
        return { type, mechId: r.u8(), watching: r.u8(), matchNo: r.u16() };
      case Down.Roster: {
        const matchNo = r.u16();
        const mechs: RosterEntry[] = [];
        for (let n = r.u8(); n > 0; n--) {
          mechs.push({
            id: r.u8(),
            kind: r.u8(),
            color: r.u8(),
            bot: r.u8() !== 0,
            kills: r.u16(),
            deaths: r.u16(),
            damage: r.u32(),
            name: r.name(),
          });
        }
        return { type, matchNo, mechs };
      }
      case Down.Effects: {
        const hits: Hit[] = [];
        for (let n = r.u8(); n > 0; n--)
          hits.push({ attacker: r.u8(), victim: r.u8(), damage: r.u16(), x: r.pos(), z: r.pos() });
        const impacts: Impact[] = [];
        for (let n = r.u8(); n > 0; n--) impacts.push({ kind: r.u8(), x: r.pos(), z: r.pos() });
        const kills: { killer: number; victim: number }[] = [];
        for (let n = r.u8(); n > 0; n--) kills.push({ killer: r.u8(), victim: r.u8() });
        const pickups: number[] = [];
        for (let n = r.u8(); n > 0; n--) pickups.push(r.u8());
        return { type, hits, impacts, kills, pickups };
      }
      case Down.MatchEnd:
        return { type, resultsSeconds: r.u8() };
      case Down.MatchStart:
        return { type, matchNo: r.u16() };
      default:
        return null;
    }
  } catch {
    return null;
  }
}
