/**
 * Voxel City's bytes inside the live channel (`/live/voxel-city`) — the server's
 * Games/City/CityWire.cs, the same layout (little-endian). The sample bytes in Wire.test.ts
 * are the server's CityWireTests.
 *
 * Up: Keys 1 (u8 keys, repeated every 100 ms — the server lets go after 0.4 s without them),
 * Hello 2 ("give me a car", after every (re)connect), Action 3 (u8 action, u8 arg).
 * Down: the frame (latest wins: the city 1, a race 2) and data — Welcome 1, Profile 2, Notice 3,
 * RaceState 4, RaceSelf 5, RaceResults 6. In a race the keys use all 8 bits (the weapons).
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
  RaceState = 4,
  RaceSelf = 5,
  RaceResults = 6,
}
export const frameMessage = 1;
export const raceFrameMessage = 2;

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
  /** In a race: the gun, a rocket, a mine. */
  Gun = 32,
  Rocket = 64,
  Mine = 128,
}

/** The keys the city takes (a race takes all 8 bits). */
export const cityKeyMask = 31;

/** The garage and the order (Up.Action). */
export enum CityAction {
  Buy = 1,
  Select = 2,
  Repair = 3,
  CancelOrder = 4,
  /** Into the stadium's next race (stopped at its gate, no order on board). */
  RaceEnter = 5,
  RaceLeave = 6,
  /** Arg = the weapon. */
  BuyWeapon = 7,
  /** Arg = the next armour level. */
  BuyArmor = 8,
  /** Arg = the weapon: a pack of its ammo. */
  BuyAmmo = 9,
  /** The only player in the lobby starts at once. */
  RaceStartNow = 10,
  /** A wrecked car is towed to the garage (`evacuationPrice`). */
  Evacuate = 11,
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
  /** Amount = the prize, arg = the place (0-based). */
  RacePrize = 15,
  /** Amount = the reward for it (paid with the prize). */
  RaceKill = 16,
  RaceDestroyed = 17,
  /** Arg = the bonus kind. */
  RaceBonus = 18,
  /** Amount = the price, arg = the weapon. */
  WeaponBought = 19,
  /** Amount = the price, arg = the level. */
  ArmorBought = 20,
  /** Amount = the price, arg = the weapon. */
  AmmoBought = 21,
  NotAtStadium = 22,
  /** Arg = the cargo on board. */
  RaceHasOrder = 23,
  /** Arg = the weapon. */
  AmmoFull = 24,
  /** Towed to the garage. Amount = the price paid; arg = the cargo given back to the pool. */
  Evacuated = 25,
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
  /** The stadium: bit per weapon owned (the gun, bit 0, always). */
  weapons: number;
  armor: number;
  /** Rounds in store per weapon (beyond the free ones a race gives). */
  ammo: [number, number, number];
  races: number;
  raceWins: number;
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

export enum RacePhase {
  Gathering = 0,
  Countdown = 1,
  Racing = 2,
  Results = 3,
  Over = 4,
}

/** A racer's flags (frames, the lobby, the results). */
export enum RacerFlag {
  Bot = 1,
  Down = 2,
  Shield = 4,
  Nitro = 8,
  Finished = 16,
}

/** The bonuses on the track (Stadium.json's `kind`). */
export enum BonusKind {
  Ammo = 0,
  Repair = 1,
  Nitro = 2,
  Shield = 3,
}

export enum ShotKind {
  Bullet = 0,
  Rocket = 1,
}

/** The race this page is in (0 = none: back in the city), sent on every change. */
export interface RaceState {
  raceId: number;
  phase: RacePhase;
  /** Seconds left of the phase when it was sent. */
  phaseLeft: number;
  laps: number;
  capacity: number;
  /** The players while gathering; every car from the start. */
  entrants: { id: number; flags: number; color: number; model: number; name: string }[];
}

/** The racer's own panel. Times in seconds. */
export interface RaceSelf {
  hp: number;
  maxHp: number;
  weapons: number;
  ammo: [number, number, number];
  /** 0 = not over the line yet. */
  lap: number;
  /** 0-based. */
  place: number;
  racers: number;
  kills: number;
  nitro: number;
  shield: number;
  /** Seconds until a destroyed car is back. */
  down: number;
  nextCheckpoint: number;
  raceSeconds: number;
}

export interface RaceResult {
  id: number;
  place: number;
  flags: number;
  /** −1 = did not finish. */
  finishSeconds: number;
  kills: number;
  prize: number;
  name: string;
}

export interface Racer {
  id: number;
  color: number;
  model: number;
  flags: number;
  /** Health, 0..100 %. */
  hp: number;
  lap: number;
  place: number;
  x: number;
  z: number;
  heading: number;
  speed: number;
  slip: number;
}

export interface RaceShot {
  id: number;
  kind: ShotKind;
  x: number;
  z: number;
  heading: number;
}

export interface RaceMine {
  id: number;
  x: number;
  z: number;
  armed: boolean;
}

export interface RaceFrame {
  serverTimeMs: number;
  phase: RacePhase;
  phaseLeft: number;
  racers: Racer[];
  shots: RaceShot[];
  mines: RaceMine[];
  /** Per bonus spot (the track's order): there now. */
  bonuses: boolean[];
}

export type CityData =
  | { kind: Down.Welcome; welcome: CityWelcome }
  | { kind: Down.Profile; profile: CityProfile }
  | { kind: Down.Notice; notice: CityNotice }
  | { kind: Down.RaceState; race: RaceState }
  | { kind: Down.RaceSelf; self: RaceSelf }
  | { kind: Down.RaceResults; results: RaceResult[] };

export const angleOf = (value: number): number => (value * Math.PI * 2) / 65536;

/** The drive keys; `racing` lets the weapon bits through (the city refuses them). */
export function writeKeys(keys: number, racing = false): Uint8Array {
  return new Uint8Array([Up.Keys, keys & (racing ? 255 : cityKeyMask)]);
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
      // The stadium's part (absent from an older server).
      const stadium = r.done
        ? {
            weapons: 1,
            armor: 0,
            ammo: [0, 0, 0] as [number, number, number],
            races: 0,
            raceWins: 0,
          }
        : {
            weapons: r.u8(),
            armor: r.u8(),
            ammo: [r.u16(), r.u8(), r.u8()] as [number, number, number],
            races: r.u32(),
            raceWins: r.u32(),
          };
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
        ...stadium,
      };
      return { kind, profile };
    }
    if (kind === Down.RaceState) {
      const raceId = r.u32();
      const phase = r.u8() as RacePhase;
      const phaseLeft = r.f32();
      const laps = r.u8();
      const capacity = r.u8();
      const entrants: RaceState['entrants'] = [];
      for (let i = 0, n = r.u8(); i < n; i++)
        entrants.push({ id: r.u32(), flags: r.u8(), color: r.u8(), model: r.u8(), name: r.name() });
      return r.done ? { kind, race: { raceId, phase, phaseLeft, laps, capacity, entrants } } : null;
    }
    if (kind === Down.RaceSelf) {
      const self: RaceSelf = {
        hp: r.f32(),
        maxHp: r.f32(),
        weapons: r.u8(),
        ammo: [r.u16(), r.u8(), r.u8()],
        lap: r.u8(),
        place: r.u8(),
        racers: r.u8(),
        kills: r.u8(),
        nitro: r.f32(),
        shield: r.f32(),
        down: r.f32(),
        nextCheckpoint: r.u8(),
        raceSeconds: r.f32(),
      };
      return r.done ? { kind, self } : null;
    }
    if (kind === Down.RaceResults) {
      const results: RaceResult[] = [];
      for (let i = 0, n = r.u8(); i < n; i++)
        results.push({
          id: r.u32(),
          place: r.u8(),
          flags: r.u8(),
          finishSeconds: r.f32(),
          kills: r.u8(),
          prize: r.i32(),
          name: r.name(),
        });
      return r.done ? { kind, results } : null;
    }
    return null;
  } catch {
    return null;
  }
}

/** A race frame; null if it is not one or malformed. */
export function readRaceFrame(bytes: Uint8Array): RaceFrame | null {
  try {
    const r = new Reader(bytes);
    if (r.u8() !== raceFrameMessage) return null;
    const serverTimeMs = r.f64();
    const phase = r.u8() as RacePhase;
    const phaseLeft = r.f32();
    const racers: Racer[] = [];
    for (let i = 0, n = r.u8(); i < n; i++)
      racers.push({
        id: r.u32(),
        color: r.u8(),
        model: r.u8(),
        flags: r.u8(),
        hp: r.u8(),
        lap: r.u8(),
        place: r.u8(),
        x: r.f32(),
        z: r.f32(),
        heading: r.f32(),
        speed: r.f32(),
        slip: r.f32(),
      });
    const shots: RaceShot[] = [];
    for (let i = 0, n = r.u8(); i < n; i++) {
      const id = r.u16();
      const kind = r.u8() as ShotKind;
      const x = r.f32();
      const z = r.f32();
      shots.push({ id, kind, x, z, heading: angleOf(r.u16()) });
    }
    const mines: RaceMine[] = [];
    for (let i = 0, n = r.u8(); i < n; i++)
      mines.push({ id: r.u16(), x: r.f32(), z: r.f32(), armed: r.u8() !== 0 });
    const bonuses: boolean[] = [];
    for (let i = 0, n = r.u8(); i < n; i++) bonuses.push(r.u8() !== 0);
    if (!r.done) return null;
    return { serverTimeMs, phase, phaseLeft, racers, shots, mines, bonuses };
  } catch {
    return null;
  }
}
