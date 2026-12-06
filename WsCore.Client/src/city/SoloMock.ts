import {
  CargoKind,
  CityAction,
  CityNoticeKind,
  WalkerState,
  type CityNotice,
  type CityNpc,
  type CityOrder,
  type CityProfile,
  type CityWalker,
} from './CityBridge';
import { carSpec, impactDamage } from './Driving';

/**
 * A stand-in for the server when the game is opened outside the portal: a profile, a few
 * traffic cars, pedestrians and orders — enough to check how everything looks. It is not
 * the game: nothing here is picked up, delivered or paid (only the garage buttons and the
 * damage of a crash do something, so their looks can be seen).
 */
export class SoloMock {
  readonly profile: CityProfile = {
    money: 1250,
    ownedCars: 1,
    selectedCar: 0,
    damage: [0, 0, 0],
    saved: false,
    orderId: 7,
    orderKind: CargoKind.Passenger,
    orderX: -6.8,
    orderZ: -30,
    orderReward: 84,
    orderDeadlineMs: 0,
    orderTipMs: 0,
    quality: 90,
    streak: 3,
    deliveries: 12,
    cooldownUntilMs: 0,
  };

  private readonly orders: CityOrder[] = [
    { id: 1, kind: CargoKind.Passenger, x: -30, z: 54.8, reward: 46 },
    { id: 2, kind: CargoKind.Parcel, x: -54.8, z: 30, reward: 58 },
    { id: 3, kind: CargoKind.Passenger, x: 6.8, z: 22, reward: 71 },
  ];

  /** Where the car starts. */
  readonly start = { x: -39, z: 45, heading: Math.PI / 2, speed: 0 };

  /**
   * The page's query can set the scene up, to look at a state without driving into it:
   * `?at=x,z,heading°` (where the car stands), `car=0..2`, `damage=0..100`, `free` (no order).
   */
  constructor(query = new URLSearchParams()) {
    const [x, z, heading] = (query.get('at') ?? '').split(',').map(Number);
    if (Number.isFinite(x) && Number.isFinite(z)) {
      this.start.x = x;
      this.start.z = z;
      if (Number.isFinite(heading)) this.start.heading = (heading * Math.PI) / 180;
    }
    const car = Number(query.get('car'));
    if (car === 1 || car === 2) {
      this.profile.selectedCar = car;
      this.profile.ownedCars |= 1 << car;
    }
    const damage = Number(query.get('damage'));
    if (damage > 0) this.profile.damage[this.profile.selectedCar] = Math.min(100, damage | 0);
    if (query.has('free')) this.profile.orderId = 0;
  }

  /** The world at a time: traffic circling a block, pedestrians in every state. */
  frame(timeMs: number): { traffic: CityNpc[]; walkers: CityWalker[]; orders: CityOrder[] } {
    const { profile } = this;
    // The order's clock runs in a loop, so every phase of the timer comes by.
    if (profile.orderId && timeMs > profile.orderDeadlineMs + 4000) {
      profile.orderDeadlineMs = timeMs + 40_000;
      profile.orderTipMs = timeMs + 28_000;
    }
    const traffic: CityNpc[] = [0, 1, 2, 3].map(index => ({
      id: index + 1,
      ...loop((timeMs / 1000) * 11 + index * 47),
      speed: 11,
      color: index * 3,
      ghost: index === 3,
    }));
    const stroll = (offset: number, span: number) => {
      const phase = (timeMs / 1000) * 1.4 + offset;
      const lap = phase % (span * 2);
      return lap < span ? { at: lap, back: false } : { at: span * 2 - lap, back: true };
    };
    const a = stroll(0, 30);
    const b = stroll(11, 24);
    const walkers: CityWalker[] = [
      {
        id: 1,
        x: -40 + a.at,
        z: 39.9,
        heading: a.back ? -Math.PI / 2 : Math.PI / 2,
        state: WalkerState.Walking,
        look: 0,
      },
      {
        id: 2,
        x: -8.1,
        z: 36 - b.at,
        heading: b.back ? Math.PI : 0,
        state: WalkerState.Walking,
        look: 1,
      },
      { id: 3, x: -22, z: 40.4, heading: Math.PI, state: WalkerState.Standing, look: 2 },
      { id: 4, x: -12, z: 44, heading: 0, state: WalkerState.KnockedDown, look: 3 },
      // The server adds a waiting passenger at every free passenger order, with ids of their own.
      { id: 1001, x: -30, z: 54.8, heading: 0, state: WalkerState.WaitingForTaxi, look: 4 },
      {
        id: 1003,
        x: 6.8,
        z: 22,
        heading: -Math.PI / 2,
        state: WalkerState.WaitingForTaxi,
        look: 1,
      },
      { id: 6, x: -34, z: 40.6, heading: Math.PI, state: WalkerState.Standing, look: 5 },
    ];
    return { traffic, walkers, orders: this.orders };
  }

  /** The garage's buttons, roughly as the server would answer them. */
  act(action: CityAction, arg: number, nowMs: number): CityNotice {
    const { profile } = this;
    const spec = carSpec(arg);
    switch (action) {
      case CityAction.Buy:
        if (profile.money < spec.price)
          return { kind: CityNoticeKind.NotEnoughMoney, amount: spec.price, arg };
        profile.money -= spec.price;
        profile.ownedCars |= 1 << spec.id; // bought, not selected: as the server does
        return { kind: CityNoticeKind.Bought, amount: spec.price, arg };
      case CityAction.Select:
        profile.selectedCar = spec.id;
        return { kind: CityNoticeKind.Selected, amount: 0, arg };
      case CityAction.Repair: {
        const car = carSpec(profile.selectedCar);
        const percent = Math.min(
          profile.damage[car.id],
          Math.floor(profile.money / car.repairPerPercent)
        );
        const cost = percent * car.repairPerPercent;
        profile.money -= cost;
        profile.damage[car.id] -= percent;
        if (car.id === 0 && profile.damage[0] > 50) {
          const free = profile.damage[0] - 50;
          profile.damage[0] = 50;
          return { kind: CityNoticeKind.FreeRepair, amount: free, arg: 0 };
        }
        return percent > 0
          ? { kind: CityNoticeKind.Repaired, amount: cost, arg: car.id }
          : {
              kind: CityNoticeKind.NotEnoughMoney,
              amount: profile.damage[car.id] * car.repairPerPercent,
              arg: car.id,
            };
      }
      default:
        profile.orderId = 0;
        profile.cooldownUntilMs = nowMs + 10_000;
        return { kind: CityNoticeKind.OrderCancelled, amount: 0, arg: 0 };
    }
  }

  /** A crash of the own car: the damage the server would have counted, or null for none. */
  crash(impact: number): CityNotice | null {
    const { profile } = this;
    const car = profile.selectedCar;
    const damage = impactDamage(impact, carSpec(car));
    if (damage <= 0 || profile.damage[car] >= 100) return null;
    profile.damage[car] = Math.min(100, profile.damage[car] + damage);
    return profile.damage[car] >= 100
      ? { kind: CityNoticeKind.Wrecked, amount: damage, arg: car }
      : { kind: CityNoticeKind.Crash, amount: damage, arg: car };
  }
}

/** A point `distance` along the right-hand lane around the block between the roads 0 and 48 (both axes). */
function loop(distance: number): { x: number; z: number; heading: number } {
  const side = 42;
  const d = ((distance % (side * 4)) + side * 4) % (side * 4);
  const along = d % side;
  switch (Math.floor(d / side)) {
    case 0:
      return { x: 3 + along, z: 3, heading: Math.PI / 2 };
    case 1:
      return { x: 45, z: 3 + along, heading: Math.PI };
    case 2:
      return { x: 45 - along, z: 45, heading: -Math.PI / 2 };
    default:
      return { x: 3, z: 45 - along, heading: 0 };
  }
}
