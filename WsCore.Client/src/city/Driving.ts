import { DriveKey } from './CityBridge';

/** The server's tick (GameServerOptions.TickIntervalMs = 33). */
export const simStep = 0.033;
export const carRadius = 1.65;
/** Speed kept per step while sliding along an obstacle. */
export const slideKeep = 0.85;
/** A slide needs at least this share of the move along its axis; a head-on hit stops. */
export const slideShare = 0.2;
const historySteps = 90;
/** How far around the expected step a snapshot is looked for, in steps. */
const lagWindow = 4;
/** How fast a correction's visual offset fades, per second. */
const offsetFade = 6;
/** The server's simulation time per tick, in ms (snapshots carry it). */
const tickMs = simStep * 1000;
/** Corrections bigger than this are shown at once rather than slid over. */
const snapDistance = 4;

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
  // A move is refused only if it pushes further in, so a car left touching an obstacle can
  // always back out. A refused move slides along the obstacle on one axis (the boxes are
  // axis-aligned) and loses speed; only a move refused on both axes stops the car. Sliding
  // also keeps a graze that only the server or only the page saw from turning into a car
  // that stands on one side and drives on the other.
  const here = collision(car.x, car.z);
  const allowed = (nx: number, nz: number) => {
    const depth = collision(nx, nz);
    return depth <= 0 || depth < here - 0.0001;
  };
  if (allowed(x, z)) {
    car.x = x;
    car.z = z;
  } else if (Math.abs(x - car.x) > slideShare * Math.abs(travel) && allowed(x, car.z)) {
    car.x = x;
    car.speed *= slideKeep;
  } else if (Math.abs(z - car.z) > slideShare * Math.abs(travel) && allowed(car.x, z)) {
    car.z = z;
    car.speed *= slideKeep;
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

interface Step extends CarState {
  /** Counts every step since the start. */
  step: number;
  /** The keys this step was driven with. */
  keys: number;
}

/**
 * The player's own car, simulated locally so it answers the keys at once; the server stays
 * the authority.
 *
 * A snapshot shows the car as it was some steps ago (about the round trip). Which step is
 * known from the snapshot's server time and a phase learnt by matching snapshots of a
 * moving car against the path driven. Reconciling puts the server's state
 * on that step and drives the steps since again with the keys that were pressed then, so
 * whatever the server saw — a post, another car, a stall — carries into the present. The
 * jump this makes on screen is not shown at once: it becomes an offset that fades away.
 */
export class PredictedCar {
  readonly state: CarState;
  private readonly previous: CarState;
  private history: Step[];
  private step = 0;
  private accumulator = 0;
  /**
   * Which of our steps a snapshot shows: step ≈ clock + `phase`, where the clock is the
   * server's tick (from the snapshot's time) or, for servers that send no time, our own
   * step when it arrived. Learnt from snapshots of a moving car.
   */
  private phase: number | null = null;
  private collision: Collision = () => -Infinity;
  /** What is drawn minus what is simulated, fading to zero. */
  private readonly offset = { x: 0, z: 0, heading: 0 };

  constructor(start: CarState) {
    this.state = { ...start };
    this.previous = { ...start };
    this.history = [{ ...start, step: 0, keys: 0 }];
  }

  advance(seconds: number, keys: number, collision: Collision): void {
    this.collision = collision;
    const elapsed = Math.min(seconds, 0.25);
    this.accumulator += elapsed;
    while (this.accumulator >= simStep) {
      this.accumulator -= simStep;
      copy(this.state, this.previous);
      stepCar(this.state, keys, simStep, collision);
      this.history.push({ ...this.state, step: ++this.step, keys });
      if (this.history.length > historySteps) this.history.shift();
    }
    const fade = Math.exp(-offsetFade * elapsed);
    this.offset.x *= fade;
    this.offset.z *= fade;
    this.offset.heading *= fade;
  }

  /** The pose to draw: between the last two steps, plus what is left of corrections. */
  pose(out: CarState): CarState {
    this.simulatedPose(out);
    out.x += this.offset.x;
    out.z += this.offset.z;
    out.heading = wrap(out.heading + this.offset.heading);
    return out;
  }

  /**
   * @param serverTimeMs the snapshot's simulation time: with it a snapshot that arrived late
   *   (a burst after a stall) still lands on its own step.
   */
  reconcile(server: CarState, serverTimeMs?: number): void {
    const clock =
      serverTimeMs !== undefined && Number.isFinite(serverTimeMs)
        ? serverTimeMs / tickMs
        : this.step;
    this.learnPhase(server, clock);
    if (this.phase === null) {
      // Until the phase is known a snapshot cannot be put on a step. While the server still
      // shows a point of the recent path (the car just starting, the link slow), wait; a
      // server car nowhere on it (blocked from the start) is taken as it is.
      if (this.history.some(p => Math.hypot(p.x - server.x, p.z - server.z) < 1)) return;
      copy(server, this.state);
      copy(server, this.previous);
      this.history = [{ ...server, step: this.step, keys: 0 }];
      this.offset.x = this.offset.z = this.offset.heading = 0;
      return;
    }
    const before = this.pose({ x: 0, z: 0, heading: 0, speed: 0 });
    // A snapshot can't be ahead of us; a drifting estimate that says so means "just now".
    const base = Math.min(
      Math.round(clock + this.phase) - this.history[0].step,
      this.history.length - 1
    );
    if (base < 0 || base >= this.history.length) {
      // Further back than remembered (a very slow link): take the server's state as it is.
      copy(server, this.state);
      copy(server, this.previous);
      this.history = [{ ...server, step: this.step, keys: 0 }];
    } else {
      const replay: CarState = { ...server };
      const previous: CarState = { ...server };
      this.history[base] = {
        ...server,
        step: this.history[base].step,
        keys: this.history[base].keys,
      };
      for (let i = base + 1; i < this.history.length; i++) {
        copy(replay, previous);
        const { step, keys } = this.history[i];
        stepCar(replay, keys, simStep, this.collision);
        this.history[i] = { ...replay, step, keys };
      }
      copy(replay, this.state);
      copy(base + 1 < this.history.length ? previous : replay, this.previous);
    }
    const after = this.simulatedPose({ x: 0, z: 0, heading: 0, speed: 0 });
    this.offset.x = before.x - after.x;
    this.offset.z = before.z - after.z;
    this.offset.heading = wrap(before.heading - after.heading);
    if (Math.hypot(this.offset.x, this.offset.z) > snapDistance) {
      this.offset.x = this.offset.z = this.offset.heading = 0;
    }
  }

  private simulatedPose(out: CarState): CarState {
    const f = this.accumulator / simStep;
    out.x = this.previous.x + (this.state.x - this.previous.x) * f;
    out.z = this.previous.z + (this.state.z - this.previous.z) * f;
    out.heading = this.previous.heading + wrap(this.state.heading - this.previous.heading) * f;
    out.speed = this.previous.speed + (this.state.speed - this.previous.speed) * f;
    return out;
  }

  /**
   * Measures the phase from a snapshot of a moving car: the step of the recent path closest
   * to it, searched only around the step the phase known so far gives (space alone is
   * ambiguous — a car that backs out of a post passes the same spots again). A standing car
   * matches any step it stood at, so it teaches nothing.
   */
  private learnPhase(server: CarState, clock: number): void {
    if (Math.abs(server.speed) <= 2) return;
    const path = this.history;
    const first = path[0].step;
    let from = 0;
    let to = path.length - 1;
    if (this.phase !== null) {
      const expected = clock + this.phase;
      from = clamp(Math.floor(expected - lagWindow) - first, 0, path.length - 1);
      to = clamp(Math.ceil(expected + lagWindow) - first, 0, path.length - 1);
    }
    let bestStep = -1;
    let bestDistance = Infinity;
    for (let i = from; i < to; i++) {
      const a = path[i];
      const b = path[i + 1];
      const ex = b.x - a.x;
      const ez = b.z - a.z;
      const length = ex * ex + ez * ez;
      const t =
        length > 0 ? clamp(((server.x - a.x) * ex + (server.z - a.z) * ez) / length, 0, 1) : 0;
      const distance = (server.x - a.x - ex * t) ** 2 + (server.z - a.z - ez * t) ** 2;
      if (distance < bestDistance) {
        bestDistance = distance;
        bestStep = a.step + t;
      }
    }
    if (bestStep < 0 || bestDistance > 1) return;
    const phase = bestStep - clock;
    this.phase = this.phase === null ? phase : this.phase + (phase - this.phase) * 0.2;
  }
}
