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
} from './net/Wire';
import { carSpec, impactDamage } from './Driving';
import { evacuationPrice } from './hud/GarageRules';
import { bay, cityMap } from './world/CityWorld';

/** The district's geometry, as the server builds its traffic, sidewalks and order spots from it. */
const roads = cityMap.roadCenters;
const half = cityMap.roadWidth / 2;
/** The middle of the right-hand lane (CityTraffic.Lane). */
const lane = half / 2;
/** Where pedestrians walk, from a road's axis (CityWalkers.Sidewalk). */
const walk = half + cityMap.sidewalk * 0.75;
/** Where orders wait, from a road's axis (CityOrders: the curb). */
const curb = half + 0.8;
/** Between two road axes. */
const mid = (a: number, b: number) => (roads[a] + roads[b]) / 2;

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
    earned: 2400,
    orderId: 7,
    orderKind: CargoKind.Passenger,
    orderX: mid(2, 3),
    orderZ: roads[1] + curb,
    orderReward: 84,
    orderDeadlineMs: 0,
    orderTipMs: 0,
    quality: 90,
    streak: 3,
    deliveries: 12,
    cooldownUntilMs: 0,
    weapons: 1,
    armor: 0,
    ammo: [0, 0, 0],
    races: 0,
    raceWins: 0,
  };

  private readonly orders: CityOrder[] = [
    { id: 1, kind: CargoKind.Passenger, x: mid(1, 2), z: roads[1] - curb, reward: 46 },
    { id: 2, kind: CargoKind.Parcel, x: roads[2] + curb, z: mid(1, 2), reward: 58 },
    { id: 3, kind: CargoKind.Passenger, x: mid(0, 1), z: roads[2] - curb, reward: 71 },
  ];

  /** Where the car starts. */
  readonly start = { ...bay(0), heading: Math.PI / 2, speed: 0 };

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
    // Traffic circles real blocks (never the garage street) in the right-hand lane.
    const circuits: [number, number, number][] = [
      [1, 1, 0],
      [1, 1, 0.5],
      [2, 0, 0.2],
      [0, 1, 0.7],
    ];
    const traffic: CityNpc[] = circuits.map(([bx, bz, offset], index) => {
      const around = blockLoop(bx, bz);
      return {
        id: index + 1,
        ...around.at((timeMs / 1000) * 11 + offset * around.length),
        speed: 11,
        color: index * 3,
        ghost: index === 3,
      };
    });
    const stroll = (offset: number, span: number) => {
      const phase = (timeMs / 1000) * 1.4 + offset;
      const lap = phase % (span * 2);
      return lap < span ? { at: lap, back: false } : { at: span * 2 - lap, back: true };
    };
    // Pedestrians on the sidewalks of the middle block and of the block by the garage street.
    const top = roads[1] + walk;
    const left = roads[1] + walk;
    const length = roads[2] - roads[1] - walk * 2;
    const a = stroll(0, length);
    const b = stroll(11, length);
    const [p1, , p3] = this.orders;
    const walkers: CityWalker[] = [
      {
        id: 1,
        x: left + a.at,
        z: top,
        heading: a.back ? -Math.PI / 2 : Math.PI / 2,
        state: WalkerState.Walking,
        look: 0,
      },
      {
        id: 2,
        x: left,
        z: top + length - b.at,
        heading: b.back ? Math.PI : 0,
        state: WalkerState.Walking,
        look: 1,
      },
      { id: 3, x: mid(1, 2) + 6, z: top, heading: Math.PI, state: WalkerState.Standing, look: 2 },
      { id: 4, x: left + 4, z: mid(1, 2), heading: 0, state: WalkerState.KnockedDown, look: 3 },
      // The server adds a waiting passenger at every free passenger order, with ids of their own.
      { id: 1001, x: p1.x, z: p1.z, heading: 0, state: WalkerState.WaitingForTaxi, look: 4 },
      { id: 1003, x: p3.x, z: p3.z, heading: Math.PI, state: WalkerState.WaitingForTaxi, look: 1 },
      {
        id: 6,
        x: mid(0, 1),
        z: roads[3] - walk,
        heading: Math.PI,
        state: WalkerState.Standing,
        look: 5,
      },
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
      case CityAction.Evacuate: {
        // The page puts the car back at the bay; the order goes, as on the server.
        const price = evacuationPrice(profile.money);
        const cargo = profile.orderId ? profile.orderKind : CargoKind.None;
        profile.money -= price;
        profile.orderId = 0;
        return { kind: CityNoticeKind.Evacuated, amount: price, arg: cargo };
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

/**
 * The right-hand lane round the block between the road axes `bx`, `bx + 1` (x) and `bz`,
 * `bz + 1` (z), clockwise seen from above: east on its north road, south on its east road…
 */
function blockLoop(bx: number, bz: number) {
  const west = roads[bx] + lane;
  const east = roads[bx + 1] - lane;
  const north = roads[bz] + lane;
  const south = roads[bz + 1] - lane;
  const width = east - west;
  const depth = south - north;
  const length = (width + depth) * 2;
  return {
    length,
    at(distance: number): { x: number; z: number; heading: number } {
      let d = ((distance % length) + length) % length;
      if (d < width) return { x: west + d, z: north, heading: Math.PI / 2 };
      d -= width;
      if (d < depth) return { x: east, z: north + d, heading: Math.PI };
      d -= depth;
      if (d < width) return { x: east - d, z: south, heading: -Math.PI / 2 };
      d -= width;
      return { x: west, z: south - d, heading: 0 };
    },
  };
}
