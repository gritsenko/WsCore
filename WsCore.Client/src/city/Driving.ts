import carRules from '../../../WsServer/WsServer/Games/City/Cars.json';
import { DriveKey } from './net/Wire';

/** The server's tick (GameServerOptions.TickIntervalMs = 33). */
export const simStep = 0.033;
export const carRadius = 1.65;
/** Speed kept per step while sliding along an obstacle. */
export const slideKeep = 0.85;
/** A slide needs at least this share of the move along its axis; a head-on hit stops. */
export const slideShare = 0.2;
/** A hit is a glance while the speed into the obstacle is at most this share of the speed. */
export const glanceShare = 0.45;
/** Speed kept per step while glancing off an obstacle. */
export const glanceKeep = 0.96;
/** How fast a glance turns the car along the obstacle, radians per second. */
export const glanceTurn = 2.5;
/** A glance hurts by only this share of the speed into the obstacle. */
export const glanceImpact = 0.5;
const historySteps = 90;
/** How far around the expected step a snapshot is looked for, in steps. */
const lagWindow = 4;
/** How fast a correction's visual offset fades, per second. */
const offsetFade = 6;
/** The server's simulation time per tick, in ms (snapshots carry it). */
const tickMs = simStep * 1000;
/** Corrections bigger than this are shown at once rather than slid over. */
const snapDistance = 4;

/** One car of Cars.json — the same numbers the server drives with. */
export interface CarSpec {
  id: number;
  name: string;
  price: number;
  maxSpeed: number;
  reverseSpeed: number;
  acceleration: number;
  turn: number;
  durability: number;
  repairPerPercent: number;
  passengerRate: number;
  parcelRate: number;
}

export const carSpecs: readonly CarSpec[] = carRules.cars;
/** The spec of a car model; an unknown model (a newer server) drives as the taxi. */
export const carSpec = (model?: number): CarSpec => carSpecs[model ?? 0] ?? carSpecs[0];
/** An impact softer than this does no damage. */
export const harmlessImpact = 6;

/** The damage, in whole percent, one impact does to a car (the server's rule). */
export function impactDamage(impact: number, spec: CarSpec = carSpecs[0]): number {
  return Math.min(18, Math.floor((Math.max(0, impact - harmlessImpact) * 1.2) / spec.durability));
}

/** Top forward speed of a car with this much damage (whole percent). */
export function topSpeed(spec: CarSpec, damage: number): number {
  return damage >= 100
    ? carRules.wreckedSpeed
    : spec.maxSpeed * (1 - carRules.damageSpeedLoss * (damage / 100));
}

export interface CarState {
  x: number;
  z: number;
  heading: number;
  /** Along the heading. */
  speed: number;
  /** Sideways, + to the car's right: a drift (absent = none). */
  slip?: number;
}

/** How fast the car really moves, sliding included. */
export const velocity = (car: CarState) => Math.hypot(car.speed, car.slip ?? 0);

export interface Obstacle {
  x: number;
  z: number;
  width: number;
  depth: number;
}

/** How deep a car at (x, z) would be in something; ≤ 0 = free. */
export type Collision = (x: number, z: number) => number;

/**
 * How the ground under the car drives: multipliers of the tyres' grip and of the top speed.
 * The city has one surface everywhere (the server's Step has none yet): the grey-road
 * experiment tries rubble with it (roadmap day 01; sectors, day 07, bring it to the server).
 */
export interface GroundSurface {
  grip: number;
  speed: number;
}
const plainGround: GroundSurface = { grip: 1, speed: 1 };

const tau = Math.PI * 2;
const wrap = (angle: number) => angle - tau * Math.round(angle / tau);
const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

/**
 * One simulation step, the same rules as the server's CityDriving.Step.
 * @param damage whole percent 0..100
 * @returns the impact: 0 for a free move, the speed lost by a slide, the whole speed
 *   when the car was stopped.
 */
export function stepCar(
  car: CarState,
  keys: number,
  dt: number,
  collision: Collision,
  spec: CarSpec = carSpecs[0],
  damage = 0,
  surface: GroundSurface = plainGround
): number {
  const throttle = (keys & DriveKey.Forward ? 1 : 0) - (keys & DriveKey.Reverse ? 1 : 0);
  const steer = (keys & DriveKey.Right ? 1 : 0) - (keys & DriveKey.Left ? 1 : 0);
  const handbrake = (keys & DriveKey.Handbrake) !== 0;
  const forwardMax = topSpeed(spec, damage) * surface.speed;
  const reverseMax = Math.min(spec.reverseSpeed, forwardMax);
  const target = throttle > 0 ? forwardMax : throttle < 0 ? -reverseMax : 0;
  const acceleration = throttle === 0 ? carRules.coast : spec.acceleration;
  if (handbrake) {
    // The locked wheels scrub the whole motion, sideways included — the brake that also
    // swings the tail round, not a way to slide on for ever.
    const moving = velocity(car);
    const scale =
      moving > 0 ? Math.max(0, moving - carRules.handbrake.deceleration * dt) / moving : 0;
    car.speed *= scale;
    car.slip = (car.slip ?? 0) * scale;
  } else car.speed += clamp(target - car.speed, -acceleration * dt, acceleration * dt);
  const grip = clamp(Math.abs(car.speed) / 5, throttle === 0 ? 0 : 0.3, 1);
  const turn = handbrake ? carRules.handbrake.turn : spec.turn;
  let turned = steer * turn * grip * Math.sign(car.speed) * dt;
  if (turned !== 0) {
    // The long body must not turn its nose or tail into something: such a turn is undone.
    const before = bodyDepth(collision, car.x, car.z, Math.sin(car.heading), Math.cos(car.heading));
    const next = car.heading + turned;
    const after = bodyDepth(collision, car.x, car.z, Math.sin(next), Math.cos(next));
    if (after > 0 && after > before + 0.0001) turned = 0;
  }
  car.heading = wrap(car.heading + turned);
  // The body turns, the motion keeps its direction: what was ahead is now partly sideways.
  const sin = Math.sin(turned);
  const cos = Math.cos(turned);
  const slip = car.slip ?? 0;
  const forward = car.speed;
  car.speed = forward * cos + slip * sin;
  car.slip = slip * cos - forward * sin;
  // The tyres take the sideways speed off: firmly while they hold, little once sliding
  // (a drift goes on while it is driven), least with the rear wheels locked.
  const tyres = carRules.grip;
  const hold =
    (handbrake
      ? tyres.handbrake
      : Math.abs(car.slip) > tyres.breakaway
        ? tyres.slide
        : tyres.hold) * surface.grip;
  car.slip -= clamp(car.slip, -hold * dt, hold * dt);
  const v = velocity(car);
  const hs = Math.sin(car.heading);
  const hc = Math.cos(car.heading);
  const dx = (hs * car.speed + hc * car.slip) * dt;
  const dz = (hs * car.slip - hc * car.speed) * dt;
  const travel = Math.hypot(dx, dz);
  const x = car.x + dx;
  const z = car.z + dz;
  // A move is refused only if it pushes further in, so a car left touching an obstacle can
  // always back out. Blocked, only the speed into the obstacle is lost (its surface from the
  // way its depth grows): the car goes on along it — round a post, along a wall. A shallow
  // glance also turns the car along it and keeps nearly all the speed; straight into
  // something, what is left along the surface is next to nothing. The body is a capsule along
  // the car (bodyDepth): narrow at the sides, long ahead.
  const depthAt = (px: number, pz: number) => bodyDepth(collision, px, pz, hs, hc);
  const here = depthAt(car.x, car.z);
  const allowed = (nx: number, nz: number) => {
    const depth = depthAt(nx, nz);
    return depth <= 0 || depth < here - 0.0001;
  };
  if (allowed(x, z)) {
    car.x = x;
    car.z = z;
    return 0;
  }
  const e = 0.05;
  let nx = depthAt(x + e, z) - depthAt(x - e, z);
  let nz = depthAt(x, z + e) - depthAt(x, z - e);
  const nl = Math.hypot(nx, nz);
  if (nl > 0 && travel > 0) {
    nx /= nl;
    nz /= nl;
    const into = (dx * nx + dz * nz) / travel;
    if (into > 0) {
      const tx = dx - nx * into * travel;
      const tz = dz - nz * into * travel;
      if (allowed(car.x + tx, car.z + tz)) {
        car.x += tx;
        car.z += tz;
        const glance = into <= glanceShare;
        if (glance) {
          const way = Math.atan2(tx, -tz) + (car.speed >= 0 ? 0 : Math.PI);
          const off = wrap(way - car.heading);
          car.heading = wrap(car.heading + clamp(off, -glanceTurn * dt, glanceTurn * dt));
        }
        // What is left of the motion, in the car's (new) frame.
        const keep = glance ? glanceKeep : slideKeep;
        const gs = Math.sin(car.heading);
        const gc = Math.cos(car.heading);
        const vx = (tx / dt) * keep;
        const vz = (tz / dt) * keep;
        car.speed = vx * gs - vz * gc;
        car.slip = vx * gc + vz * gs;
        return glance ? v * into * glanceImpact : v * into * into;
      }
    }
  }
  if (Math.abs(dx) > slideShare * travel && allowed(x, car.z)) {
    car.x = x;
    car.speed *= slideKeep;
    car.slip *= slideKeep;
    return v * (1 - slideKeep);
  }
  if (Math.abs(dz) > slideShare * travel && allowed(car.x, z)) {
    car.z = z;
    car.speed *= slideKeep;
    car.slip *= slideKeep;
    return v * (1 - slideKeep);
  }
  car.speed = 0;
  car.slip = 0;
  return v;
}

/** The body's circles: this radius (about half the car's width)… */
export const bodyRadius = 1.15;
/** …at the middle and this far ahead and behind it. */
export const bodyReach = 1;

/**
 * How deep the car's body — a capsule of three circles along it — would be in anything, from
 * `collision`, which measures a round car of `carRadius` at a point (≤ 0 = free): every
 * obstacle's depth falls by as much as the radius shrinks, so the same function serves.
 * @param sin, cos of the car's heading
 */
export function bodyDepth(collision: Collision, x: number, z: number, sin: number, cos: number) {
  const fx = sin * bodyReach;
  const fz = -cos * bodyReach;
  const deepest = Math.max(collision(x, z), collision(x + fx, z + fz), collision(x - fx, z - fz));
  return deepest - (carRadius - bodyRadius);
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

/** The part of a frame's driver state the physics depends on. */
export interface CarCondition {
  model?: number;
  damage?: number;
}

const copy = (from: CarState, to: CarState) => {
  to.x = from.x;
  to.z = from.z;
  to.heading = from.heading;
  to.speed = from.speed;
  to.slip = from.slip ?? 0;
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
  private spec: CarSpec = carSpecs[0];
  private damage = 0;
  private impact = 0;
  /** The ground under the car, when it is not the same everywhere (the grey-road experiment). */
  surfaceAt: ((x: number, z: number) => GroundSurface) | null = null;

  /** @param start may carry the car's model and damage, as a frame's driver state does. */
  constructor(start: CarState & CarCondition) {
    this.state = {
      x: start.x,
      z: start.z,
      heading: start.heading,
      speed: start.speed,
      slip: start.slip ?? 0,
    };
    this.previous = { ...this.state };
    this.history = [{ ...this.state, step: 0, keys: 0 }];
    this.setCar(start.model, start.damage);
  }

  /** A spec of its own — the stadium's nitro: what the server drives with now. */
  setSpec(spec: CarSpec, damage = 0): void {
    this.spec = spec;
    this.damage = damage;
  }

  /** Which car is driven and how damaged it is: what the server's physics uses. */
  setCar(model?: number, damage?: number): void {
    this.spec = carSpec(model);
    this.damage = clamp(Math.round(damage ?? 0), 0, 100);
  }

  /**
   * The hardest impact the local simulation has seen since the last call (replays of the
   * past don't count): lets the page react to a crash before the server tells of it.
   */
  takeImpact(): number {
    const impact = this.impact;
    this.impact = 0;
    return impact;
  }

  advance(seconds: number, keys: number, collision: Collision): void {
    this.collision = collision;
    const elapsed = Math.min(seconds, 0.25);
    this.accumulator += elapsed;
    while (this.accumulator >= simStep) {
      this.accumulator -= simStep;
      copy(this.state, this.previous);
      const impact = stepCar(
        this.state,
        keys,
        simStep,
        collision,
        this.spec,
        this.damage,
        this.surfaceAt?.(this.state.x, this.state.z)
      );
      this.impact = Math.max(this.impact, impact);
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
   * @param update the server's state of the car; its `model` and `damage` (when the frame
   *   has them) are what the steps since are driven again with.
   * @param serverTimeMs the snapshot's simulation time: with it a snapshot that arrived late
   *   (a burst after a stall) still lands on its own step.
   */
  reconcile(update: CarState & CarCondition, serverTimeMs?: number): void {
    const server: CarState = {
      x: update.x,
      z: update.z,
      heading: update.heading,
      speed: update.speed,
      slip: update.slip ?? 0,
    };
    if (update.model !== undefined || update.damage !== undefined)
      this.setCar(update.model, update.damage);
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
        stepCar(
          replay,
          keys,
          simStep,
          this.collision,
          this.spec,
          this.damage,
          this.surfaceAt?.(replay.x, replay.z)
        );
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
    const slip = this.previous.slip ?? 0;
    out.slip = slip + ((this.state.slip ?? 0) - slip) * f;
    return out;
  }

  /**
   * Measures the phase from a snapshot of a moving car: the step of the recent path closest
   * to it, searched only around the step the phase known so far gives (space alone is
   * ambiguous — a car that backs out of a post passes the same spots again). A standing car
   * matches any step it stood at, so it teaches nothing.
   */
  private learnPhase(server: CarState, clock: number): void {
    if (velocity(server) <= 2) return;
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
