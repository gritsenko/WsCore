import { DriveKey } from './CityBridge';

/** The server's tick (GameServerOptions.TickIntervalMs = 33). */
export const simStep = 0.033;
export const carRadius = 1.65;
/** Share of the error to the server's car removed per snapshot. */
const reconcileGain = 0.3;
const snapDistance = 5;
const historySteps = 45;

export interface CarState {
  x: number;
  z: number;
  heading: number;
  speed: number;
}

export interface Obstacle {
  x: number;
  z: number;
  width: number;
  depth: number;
}

/** How deep a car at (x, z) would be in something; ≤ 0 = free. */
export type Collision = (x: number, z: number) => number;

const tau = Math.PI * 2;
const wrap = (angle: number) => angle - tau * Math.round(angle / tau);
const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

/** One simulation step, the same rules as the server's CityDriving.Step. */
export function stepCar(car: CarState, keys: number, dt: number, collision: Collision): void {
  const throttle = (keys & DriveKey.Forward ? 1 : 0) - (keys & DriveKey.Reverse ? 1 : 0);
  const steer = (keys & DriveKey.Right ? 1 : 0) - (keys & DriveKey.Left ? 1 : 0);
  const handbrake = (keys & DriveKey.Handbrake) !== 0;
  let target = throttle > 0 ? 31 : throttle < 0 ? -12 : 0;
  let acceleration = throttle === 0 ? 8 : 23;
  if (handbrake) {
    target = 0;
    acceleration = 31;
  }
  car.speed += clamp(target - car.speed, -acceleration * dt, acceleration * dt);
  const grip = clamp(Math.abs(car.speed) / 5, throttle === 0 ? 0 : 0.3, 1);
  const turn = handbrake ? 3.2 : 2.15;
  car.heading = wrap(car.heading + steer * turn * grip * Math.sign(car.speed) * dt);
  const travel = car.speed * dt;
  const x = car.x + Math.sin(car.heading) * travel;
  const z = car.z - Math.cos(car.heading) * travel;
  // Refused only if it pushes further in: a car the server's correction left touching an
  // obstacle can always back out instead of sticking to it.
  const depth = collision(x, z);
  if (depth <= 0 || depth < collision(car.x, car.z) - 0.0001) {
    car.x = x;
    car.z = z;
  } else {
    car.speed = 0;
  }
}

/** The district's static collision, as on the server: the limit and every box. */
export function mapCollision(limit: number, obstacles: readonly Obstacle[]): Collision {
  return (x, z) => {
    let depth = Math.max(Math.abs(x), Math.abs(z)) + carRadius - limit;
    for (const box of obstacles) {
      const dx = Math.max(0, Math.abs(x - box.x) - box.width / 2);
      const dz = Math.max(0, Math.abs(z - box.z) - box.depth / 2);
      depth = Math.max(depth, carRadius - Math.hypot(dx, dz));
    }
    return depth;
  };
}

const copy = (from: CarState, to: CarState) => {
  to.x = from.x;
  to.z = from.z;
  to.heading = from.heading;
  to.speed = from.speed;
};

/**
 * The player's own car, simulated locally so it answers the keys at once. The server
 * stays the authority: every snapshot is matched against the path driven recently
 * (snapshots arrive late, so they show an earlier point of it) and the difference is
 * eased away; a car far off is put where the server has it.
 */
export class PredictedCar {
  readonly state: CarState;
  private readonly previous: CarState;
  private history: CarState[] = [];
  private accumulator = 0;

  constructor(start: CarState) {
    this.state = { ...start };
    this.previous = { ...start };
    this.history.push({ ...start });
  }

  advance(seconds: number, keys: number, collision: Collision): void {
    this.accumulator += Math.min(seconds, 0.25);
    while (this.accumulator >= simStep) {
      this.accumulator -= simStep;
      copy(this.state, this.previous);
      stepCar(this.state, keys, simStep, collision);
      this.history.push({ ...this.state });
      if (this.history.length > historySteps) this.history.shift();
    }
  }

  /** The pose between the last two steps, for drawing at display rate. */
  pose(out: CarState): CarState {
    const f = this.accumulator / simStep;
    out.x = this.previous.x + (this.state.x - this.previous.x) * f;
    out.z = this.previous.z + (this.state.z - this.previous.z) * f;
    out.heading = this.previous.heading + wrap(this.state.heading - this.previous.heading) * f;
    out.speed = this.previous.speed + (this.state.speed - this.previous.speed) * f;
    return out;
  }

  reconcile(server: CarState): void {
    const near = this.nearestPast(server);
    const dx = server.x - near.x;
    const dz = server.z - near.z;
    if (Math.hypot(dx, dz) > snapDistance) {
      copy(server, this.state);
      copy(server, this.previous);
      this.history = [{ ...server }];
      return;
    }
    const shift: CarState = {
      x: dx * reconcileGain,
      z: dz * reconcileGain,
      heading: wrap(server.heading - near.heading) * reconcileGain,
      speed: (server.speed - near.speed) * reconcileGain,
    };
    // Move the remembered path too, or the next snapshot would correct the same error again.
    for (const pose of [this.state, this.previous, ...this.history]) {
      pose.x += shift.x;
      pose.z += shift.z;
      pose.heading = wrap(pose.heading + shift.heading);
      pose.speed += shift.speed;
    }
  }

  /** The point of the recent path closest to where the server has the car. */
  private nearestPast(server: CarState): CarState {
    const path = this.history;
    let best: CarState = path[path.length - 1];
    let bestDistance = Infinity;
    for (let i = 0; i < path.length; i++) {
      const a = path[i];
      const b = path[Math.min(i + 1, path.length - 1)];
      const ex = b.x - a.x;
      const ez = b.z - a.z;
      const length = ex * ex + ez * ez;
      const t =
        length > 0 ? clamp(((server.x - a.x) * ex + (server.z - a.z) * ez) / length, 0, 1) : 0;
      const x = a.x + ex * t;
      const z = a.z + ez * t;
      const distance = (server.x - x) ** 2 + (server.z - z) ** 2;
      if (distance < bestDistance) {
        bestDistance = distance;
        best = {
          x,
          z,
          heading: a.heading + wrap(b.heading - a.heading) * t,
          speed: a.speed + (b.speed - a.speed) * t,
        };
      }
    }
    return best;
  }
}
