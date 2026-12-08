/**
 * Voxel City's bytes inside the live channel (`/live/voxel-city`) — the server's
 * Games/City/CityWire.cs, the same layout (little-endian). The sample bytes in Wire.test.ts
 * are the server's CityWireTests.
 *
 * Up: Keys 1 (u8 keys, repeated every 100 ms — the server lets go after 0.4 s without them),
 * Hello 2 ("give me a car", after every (re)connect), Action 3 (u8 action, u8 arg).
 * Down: the frame (latest wins) and data — Welcome 1, Profile 2, Notice 3.
 */

export const citySlug = 'voxel-city';

export const enum Up {
  Keys = 1,
  Hello = 2,
  Action = 3,
}
export const enum Down {
  Welcome = 1,
  Profile = 2,
  Notice = 3,
}
export const frameMessage = 1;

/** Why the page only watches (Welcome). */
export const enum Watching {
  None = 0,
  OtherTab = 1,
  Full = 2,
}

export enum DriveKey {
  Forward = 1,
  Reverse = 2,
  Right = 4,
  Left = 8,
  Handbrake = 16,
}

/** The garage and the order (Up.Action). */
export enum CityAction {
  Buy = 1,
  Select = 2,
  Repair = 3,
  CancelOrder = 4,
}

/** 1 a passenger, 2 a parcel (0 = nothing, for a car's cargo). */
export enum CargoKind {
  None = 0,
  Passenger = 1,
  Parcel = 2,
}

/** A notice's kind (Down.Notice). */
export enum CityNoticeKind {
  OrderTaken = 1,
  Delivered = 2,
  DeliveredLate = 3,
  Crash = 4,
  PedestrianFine = 5,
  Bought = 6,
  Selected = 7,
  Repaired = 8,
  NotEnoughMoney = 9,
  OrderCancelled = 10,
  Wrecked = 11,
  NotInGarage = 12,
  FreeRepair = 14,
}

/** A pedestrian's state. */
export enum WalkerState {
  Walking = 0,
  Standing = 1,
  KnockedDown = 2,
  WaitingForTaxi = 3,
}

export interface CityCar {
  clientId: number;
  name: string | null;
  x: number;
  z: number;
  heading: number;
  speed: number;
  /** Sideways speed, + to the car's right (a drift). */
  slip?: number;
  /** Paint index given by the server. */
  color?: number;
  /** Cars.json id. */
  model?: number;
  /** Whole percent 0..100; the physics uses exactly this. */
  damage?: number;
  cargo?: CargoKind;
}

export interface CityNpc {
  id: number;
  x: number;
  z: number;
  heading: number;
  speed: number;
  color: number;
  ghost: boolean;
}

export interface CityWalker {
  id: number;
  x: number;
  z: number;
  heading: number;
  state: WalkerState;
  look: number;
}

export interface CityOrder {
  id: number;
  kind: CargoKind;
  x: number;
  z: number;
  /** Base fare, before the car's rate, tips and the streak. */
  reward: number;
}

export interface CityState {
  /** The own car (0 = none: watching). */
  clientId: number;
  cars: CityCar[];
  serverTimeMs?: number;
  traffic?: CityNpc[];
  walkers?: CityWalker[];
  orders?: CityOrder[];
}

/** The player's own progress (Down.Profile). Times are in the frames' serverTimeMs. */
export interface CityProfile {
  money: number;
  /** Bit mask, bit = car id. */
  ownedCars: number;
  selectedCar: number;
  /** Whole percent per car id. */
  damage: number[];
  /** 0 = no order. */
  orderId: number;
  orderKind: CargoKind;
  orderX: number;
  orderZ: number;
  /** What delivering now would pay (no tip). */
  orderReward: number;
  orderDeadlineMs: number;
  /** Delivered before this: +30 % tip. */
  orderTipMs: number;
  /** 40..100 %. */
  quality: number;
  streak: number;
  deliveries: number;
  /** The total ever earned (the platform's board `earned`). */
  earned: number;
  cooldownUntilMs: number;
}

/** Set in `arg` of a Delivered notice when the fare included the tip. */
export const cityTipFlag = 0x80;

export interface CityNotice {
  kind: CityNoticeKind;
  /** Money or damage percent, by kind. */
  amount: number;
  /** A car id or a cargo kind, by kind; Delivered adds `cityTipFlag`. */
  arg: number;
}

export interface CityWelcome {
  /** The own car's id (= the connection's), 0 = watching. */
  carId: number;
  watching: Watching;
}

export type CityData =
  | { kind: Down.Welcome; welcome: CityWelcome }
  | { kind: Down.Profile; profile: CityProfile }
  | { kind: Down.Notice; notice: CityNotice };

export const angleOf = (value: number): number => (value * Math.PI * 2) / 65536;

export function writeKeys(keys: number): Uint8Array {
  return new Uint8Array([Up.Keys, keys & 31]);
}

export function writeHello(): Uint8Array {
  return new Uint8Array([Up.Hello]);
}

export function writeAction(action: CityAction, arg: number): Uint8Array {
  return new Uint8Array([Up.Action, action & 255, arg & 255]);
}

/** A cursor over little-endian bytes; reading past the end throws (the message is dropped). */
class Reader {
  private at = 0;
  private readonly view: DataView;
  private static readonly decoder = new TextDecoder();

  constructor(private readonly bytes: Uint8Array) {
    this.view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  }

  get done(): boolean {
    return this.at === this.bytes.length;
  }

  private take(n: number): number {
    const at = this.at;
    if (at + n > this.bytes.length) throw new RangeError('short message');
    this.at += n;
    return at;
  }

  u8 = () => this.view.getUint8(this.take(1));
  u16 = () => this.view.getUint16(this.take(2), true);
  u32 = () => this.view.getUint32(this.take(4), true);
  i32 = () => this.view.getInt32(this.take(4), true);
  f32 = () => this.view.getFloat32(this.take(4), true);
  f64 = () => this.view.getFloat64(this.take(8), true);
  name = () => {
    const n = this.u8();
    const at = this.take(n);
    return Reader.decoder.decode(this.bytes.subarray(at, at + n));
  };
}

/** A frame as the page draws it (`clientId` = the own car, set from the welcome). Null if malformed. */
export function readFrame(bytes: Uint8Array, ownCar: number): CityState | null {
  try {
    const r = new Reader(bytes);
    if (r.u8() !== frameMessage) return null;
    const serverTimeMs = r.f64();
    const cars: CityCar[] = [];
    for (let i = 0, n = r.u8(); i < n; i++) {
      const clientId = r.u32();
      const color = r.u8();
      const model = r.u8();
      const damage = r.u8();
      const cargo = r.u8() as CargoKind;
      const x = r.f32();
      const z = r.f32();
      const heading = r.f32();
      const speed = r.f32();
      const slip = r.f32();
      cars.push({
        clientId,
        color,
        model,
        damage,
        cargo,
        x,
        z,
        heading,
        speed,
        slip,
        name: r.name(),
      });
    }
    const traffic: CityNpc[] = [];
    for (let i = 0, n = r.u8(); i < n; i++) {
      const id = r.u16();
      const x = r.f32();
      const z = r.f32();
      const heading = angleOf(r.u16());
      const speed = r.f32();
      traffic.push({ id, x, z, heading, speed, color: r.u8(), ghost: r.u8() !== 0 });
    }
    const walkers: CityWalker[] = [];
    for (let i = 0, n = r.u8(); i < n; i++) {
      const id = r.u16();
      const x = r.f32();
      const z = r.f32();
      const heading = angleOf(r.u16());
      walkers.push({ id, x, z, heading, state: r.u8() as WalkerState, look: r.u8() });
    }
    const orders: CityOrder[] = [];
    for (let i = 0, n = r.u8(); i < n; i++) {
      const id = r.u32();
      const kind = r.u8() as CargoKind;
      const x = r.f32();
      const z = r.f32();
      orders.push({ id, kind, x, z, reward: r.i32() });
    }
    if (!r.done) return null;
    return { clientId: ownCar, serverTimeMs, cars, traffic, walkers, orders };
  } catch {
    return null;
  }
}

/** A reliable message from the server; null if unknown or malformed. */
export function readData(bytes: Uint8Array): CityData | null {
  try {
    const r = new Reader(bytes);
    const kind = r.u8();
    if (kind === Down.Welcome) {
      const welcome = { carId: r.u32(), watching: r.u8() as Watching };
      return r.done ? { kind, welcome } : null;
    }
    if (kind === Down.Notice) {
      const notice = { kind: r.u8() as CityNoticeKind, amount: r.i32(), arg: r.u8() };
      return r.done ? { kind, notice } : null;
    }
    if (kind === Down.Profile) {
      const money = r.i32();
      const ownedCars = r.u8();
      const selectedCar = r.u8();
      const damage: number[] = [];
      for (let i = 0, n = r.u8(); i < n; i++) damage.push(r.u8());
      const deliveries = r.u32();
      const earned = r.f64();
      const streak = r.u8();
      const cooldownUntilMs = r.f64();
      const orderId = r.u32();
      const orderKind = r.u8() as CargoKind;
      const orderX = r.f32();
      const orderZ = r.f32();
      const orderReward = r.i32();
      const orderDeadlineMs = r.f64();
      const orderTipMs = r.f64();
      const quality = r.u8();
      if (!r.done) return null;
      const profile: CityProfile = {
        money,
        ownedCars,
        selectedCar,
        damage,
        orderId,
        orderKind,
        orderX,
        orderZ,
        orderReward,
        orderDeadlineMs,
        orderTipMs,
        quality,
        streak,
        deliveries,
        earned,
        cooldownUntilMs,
      };
      return { kind, profile };
    }
    return null;
  } catch {
    return null;
  }
}
