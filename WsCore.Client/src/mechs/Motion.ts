import { arena as defaultArena, type ArenaMap, type MechSpec } from './Rules';

/** What the walking step moves (the server's MechBody). */
export interface MechBody {
  x: number;
  z: number;
  vx: number;
  vz: number;
  /** Seconds the ability still runs (a dash moves the mech while this is > 0). */
  abilityTime: number;
  abilityCooldown: number;
  dashX: number;
  dashZ: number;
}

export const newBody = (x = 0, z = 0): MechBody => ({
  x,
  z,
  vx: 0,
  vz: 0,
  abilityTime: 0,
  abilityCooldown: 0,
  dashX: 0,
  dashZ: 0,
});

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/** Pushes a circle out of every obstacle it overlaps and back inside (MechMap.Resolve). */
export function resolve(
  map: ArenaMap,
  x: number,
  z: number,
  radius: number
): { x: number; z: number } {
  for (let pass = 0; pass < 2; pass++) {
    for (const o of map.obstacles) {
      const minX = o.x - o.width / 2;
      const maxX = o.x + o.width / 2;
      const minZ = o.z - o.depth / 2;
      const maxZ = o.z + o.depth / 2;
      const dx = x - clamp(x, minX, maxX);
      const dz = z - clamp(z, minZ, maxZ);
      const d2 = dx * dx + dz * dz;
      if (d2 >= radius * radius) continue;
      if (d2 > 1e-8) {
        const d = Math.sqrt(d2);
        x += (dx / d) * (radius - d);
        z += (dz / d) * (radius - d);
        continue;
      }
      const left = x - minX + radius;
      const right = maxX - x + radius;
      const top = z - minZ + radius;
      const bottom = maxZ - z + radius;
      const least = Math.min(left, right, top, bottom);
      if (least === left) x -= left;
      else if (least === right) x += right;
      else if (least === top) z -= top;
      else z += bottom;
    }
  }
  const edge = map.limit - radius;
  return { x: clamp(x, -edge, edge), z: clamp(z, -edge, edge) };
}

/**
 * One walking step — the server's MechMotion.Step, the same arithmetic. Returns true when
 * the ability started.
 */
export function stepMech(
  b: MechBody,
  moveX: number,
  moveZ: number,
  ability: boolean,
  canAct: boolean,
  spec: MechSpec,
  dt: number,
  map: ArenaMap = defaultArena
): boolean {
  let started = false;
  b.abilityCooldown = Math.max(0, b.abilityCooldown - dt);
  b.abilityTime = Math.max(0, b.abilityTime - dt);
  let len = Math.sqrt(moveX * moveX + moveZ * moveZ);
  if (len > 1) {
    moveX /= len;
    moveZ /= len;
    len = 1;
  }
  if (!canAct) {
    moveX = moveZ = 0;
    len = 0;
  }
  if (ability && canAct && b.abilityCooldown <= 0 && b.abilityTime <= 0) {
    if (spec.ability.kind === 'dash') {
      let dx = moveX;
      let dz = moveZ;
      let dl = len;
      if (dl < 0.2) {
        dx = b.vx;
        dz = b.vz;
        dl = Math.sqrt(dx * dx + dz * dz);
      }
      if (dl > 0.2) {
        b.dashX = dx / dl;
        b.dashZ = dz / dl;
        started = true;
      }
    } else {
      started = true;
    }
    if (started) {
      b.abilityTime = spec.ability.duration;
      b.abilityCooldown = spec.ability.cooldown;
    }
  }
  if (spec.ability.kind === 'dash' && b.abilityTime > 0) {
    const speed = spec.ability.power / spec.ability.duration;
    b.vx = b.dashX * speed;
    b.vz = b.dashZ * speed;
  } else {
    let ex = moveX * spec.speed - b.vx;
    let ez = moveZ * spec.speed - b.vz;
    const e = Math.sqrt(ex * ex + ez * ez);
    const max = spec.acceleration * dt;
    if (e > max) {
      ex *= max / e;
      ez *= max / e;
    }
    b.vx += ex;
    b.vz += ez;
  }
  const wantX = b.x + b.vx * dt;
  const wantZ = b.z + b.vz * dt;
  const { x, z } = resolve(map, wantX, wantZ, spec.radius);
  if (x !== wantX || z !== wantZ) {
    b.vx = (x - b.x) / dt;
    b.vz = (z - b.z) / dt;
  }
  b.x = x;
  b.z = z;
  return started;
}

/** Turns a heading towards another by at most `maxStep` radians (MechArena.TurnTowards). */
export function turnTowards(from: number, to: number, maxStep: number): number {
  const delta = remainder(to - from);
  if (Math.abs(delta) <= maxStep) return remainder(to);
  return remainder(from + Math.sign(delta) * maxStep);
}

/** IEEE remainder by a full turn: −π..π. */
export function remainder(angle: number): number {
  return angle - 2 * Math.PI * Math.round(angle / (2 * Math.PI));
}
