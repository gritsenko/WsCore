export const citySlug = 'voxel-city';
export const cityBridgeSource = 'wscore-city';
export const cityTimedSnapshotsFlag = 32;
/** The page understands CityFrameEvent (traffic, pedestrians, orders, car models). */
export const cityFrameFlag = 64;

export enum DriveKey {
  Forward = 1,
  Reverse = 2,
  Right = 4,
  Left = 8,
  Handbrake = 16,
}

/** CityActionRequest.Action. */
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

/** CityNoticeEvent.Kind. */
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

/** CityWalkerState.State. */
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
  /** Paint index given by the server (absent from servers before it was added). */
  color?: number;
  /** Cars.json id (absent from servers before the gameplay update = the taxi). */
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
  clientId: number;
  cars: CityCar[];
  serverTimeMs?: number;
  /** Absent from servers before the gameplay update. */
  traffic?: CityNpc[];
  walkers?: CityWalker[];
  orders?: CityOrder[];
}

/** The driver's own progress (CityProfileEvent). Times are in the frames' serverTimeMs. */
export interface CityProfile {
  money: number;
  /** Bit mask, bit = car id. */
  ownedCars: number;
  selectedCar: number;
  /** Whole percent per car id. */
  damage: number[];
  /** Progress is stored; false = an anonymous visitor, lost on leaving. */
  saved: boolean;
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

/**
 * Messages between the portal page and the game's iframe (all with `source: cityBridgeSource`).
 * Down (page → iframe): `{ state }`, `{ profile }`, `{ notice }`.
 * Up (iframe → page): `{ hello: true }` once at start (the page answers with the latest profile),
 * `{ keys }` (0..31), `{ action: { action, arg } }`.
 */
export type CityDownMessage =
  | { source: typeof cityBridgeSource; state: CityState }
  | { source: typeof cityBridgeSource; profile: CityProfile }
  | { source: typeof cityBridgeSource; notice: CityNotice };

export type CityUpMessage =
  | { source: typeof cityBridgeSource; hello: true }
  | { source: typeof cityBridgeSource; keys: number }
  | { source: typeof cityBridgeSource; action: { action: CityAction; arg: number } };
