import { newBody, stepMech, type MechBody } from '../Motion';
import { mechSpec, type ArenaMap, arena as defaultArena } from '../Rules';
import type { MechState } from './Wire';

export interface PredictedStep {
  seq: number;
  moveX: number;
  moveZ: number;
  ability: boolean;
}

/** Corrections longer than this are shown at once (a respawn, a big push). */
export const snapDistance = 4;
const historyLength = 120;

const newer = (a: number, b: number) => ((a - b) & 0xffff) !== 0 && ((a - b) & 0xffff) < 0x8000;

/**
 * The own mech, predicted: each input step is applied here at once (the same step as the
 * server's) and kept; when a frame says which step the server applied last, the mech is put
 * where the server had it and the steps since are applied again. What that moves the mech by
 * becomes a visual offset that fades, so corrections never jump.
 */
export class PredictedMech {
  readonly body: MechBody = newBody();
  kind = 0;
  private readonly steps: PredictedStep[] = [];
  private seq = 0;
  offsetX = 0;
  offsetZ = 0;
  /** Seeded by the first frame with the own mech. */
  ready = false;

  constructor(private readonly map: ArenaMap = defaultArena) {}

  /** The next input step: applied now, numbered, kept for replays. */
  step(moveX: number, moveZ: number, ability: boolean, canAct: boolean, dt: number): PredictedStep {
    this.seq = (this.seq + 1) & 0xffff;
    const step = { seq: this.seq, moveX, moveZ, ability };
    if (this.ready)
      stepMech(this.body, moveX, moveZ, ability, canAct, mechSpec(this.kind), dt, this.map);
    this.steps.push(step);
    if (this.steps.length > historyLength) this.steps.shift();
    return step;
  }

  /** The last few steps, oldest first (each input message repeats them, in case one is lost). */
  recent(count: number): PredictedStep[] {
    return this.steps.slice(-count);
  }

  /** The server's word on the own mech. */
  reconcile(state: MechState, canAct: boolean, dt: number): void {
    const visualX = this.body.x + this.offsetX;
    const visualZ = this.body.z + this.offsetZ;
    const b = this.body;
    this.kind = state.kind;
    b.x = state.x;
    b.z = state.z;
    b.vx = state.vx;
    b.vz = state.vz;
    b.abilityTime = state.abilityTime;
    b.abilityCooldown = state.abilityCooldown;
    const v = Math.hypot(b.vx, b.vz);
    if (v > 0.1) {
      b.dashX = b.vx / v;
      b.dashZ = b.vz / v;
    }
    // Steps the server has applied are done with.
    while (this.steps.length > 0 && !newer(this.steps[0].seq, state.ack)) this.steps.shift();
    const spec = mechSpec(this.kind);
    for (const step of this.steps)
      stepMech(b, step.moveX, step.moveZ, step.ability, canAct, spec, dt, this.map);

    if (!this.ready) {
      this.ready = true;
      this.offsetX = this.offsetZ = 0;
      return;
    }
    this.offsetX = visualX - b.x;
    this.offsetZ = visualZ - b.z;
    if (Math.hypot(this.offsetX, this.offsetZ) > snapDistance) this.offsetX = this.offsetZ = 0;
  }

  /** Lets the visual offset fade (about 0.1 s). */
  fade(seconds: number): void {
    const keep = Math.exp(-seconds * 10);
    this.offsetX *= keep;
    this.offsetZ *= keep;
  }

  get x(): number {
    return this.body.x + this.offsetX;
  }

  get z(): number {
    return this.body.z + this.offsetZ;
  }

  reset(): void {
    this.ready = false;
    this.steps.length = 0;
    this.offsetX = this.offsetZ = 0;
  }
}
