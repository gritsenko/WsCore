/**
 * Damage numbers that fly off a hit mech: anchored to the spot in the world (they stay over it
 * as the view scrolls), popping big, then rising and dropping off to the side in whole HUD
 * pixels. Quick hits on the same mech (a machine gun) add up in one number that pops again, while
 * it is young; an older one is left to fly off and a new one starts.
 */

export type DamageKind = 'mine' | 'taken';

export interface FloatingNumber {
  victim: number;
  kind: DamageKind;
  value: number;
  /** The world spot it rises from. */
  x: number;
  y: number;
  z: number;
  /** Sideways drift, HUD units over its life (−1 … 1 picked at random). */
  drift: number;
  born: number;
  /** When it last grew (a pop restarts). */
  bumped: number;
  element: HTMLElement | null;
}

/** How long a number lives; how long after a hit the next one on the same mech joins it. */
export const lifeMs = 900;
export const mergeMs = 350;
const popMs = 110;
/** At least this much is a "big" hit, drawn twice the size. */
export const bigHit = 60;

/**
 * Where a number is `age` ms after its last bump: offset in HUD units from its anchor on the
 * screen (up is negative y), its scale and opacity. Pure, for the tests.
 */
export function numberMotion(
  ageSinceBorn: number,
  ageSinceBump: number,
  drift: number
): { dx: number; dy: number; scale: number; opacity: number } {
  const t = Math.min(1, ageSinceBorn / lifeMs);
  // Up fast, slowing; then falling away a little, like something thrown.
  const rise = 26 * (1 - (1 - t) * (1 - t)) - 10 * t * t;
  const scale = ageSinceBump < popMs ? 1.5 - (0.5 * ageSinceBump) / popMs : 1;
  // Fades in three steps over the last third.
  const opacity = t < 2 / 3 ? 1 : Math.ceil((1 - t) * 9) / 3;
  return { dx: drift * (6 + 12 * t), dy: -rise, scale: Math.round(scale * 4) / 4, opacity };
}

export class DamageNumbers {
  readonly live: FloatingNumber[] = [];

  constructor(private readonly layer: HTMLElement | null) {}

  /** A hit: a new number, or the recent one on the same mech grows. */
  add(
    victim: number,
    kind: DamageKind,
    amount: number,
    x: number,
    y: number,
    z: number,
    now: number,
    random = Math.random
  ): FloatingNumber {
    const recent = this.live.find(
      n =>
        n.victim === victim &&
        n.kind === kind &&
        now - n.bumped < mergeMs &&
        now - n.born < lifeMs / 2
    );
    if (recent) {
      recent.value += amount;
      recent.bumped = now;
      this.paint(recent);
      return recent;
    }
    const number: FloatingNumber = {
      victim,
      kind,
      value: amount,
      x,
      y,
      z,
      drift: random() * 2 - 1,
      born: now,
      bumped: now,
      element: null,
    };
    if (this.layer) {
      number.element = document.createElement('div');
      this.layer.appendChild(number.element);
    }
    this.paint(number);
    this.live.push(number);
    return number;
  }

  private paint(n: FloatingNumber): void {
    if (!n.element) return;
    n.element.textContent = String(n.value);
    n.element.className = `damage-number ${n.kind}${n.value >= bigHit ? ' big' : ''}`;
  }

  /**
   * Places every number: `project` puts a world point on the screen (CSS pixels), `unit` is
   * the HUD unit in CSS pixels (positions land on its grid).
   */
  update(
    now: number,
    unit: number,
    project: (x: number, y: number, z: number) => { x: number; y: number }
  ): void {
    for (let i = this.live.length - 1; i >= 0; i--) {
      const n = this.live[i];
      if (now - n.born >= lifeMs) {
        n.element?.remove();
        this.live.splice(i, 1);
        continue;
      }
      if (!n.element) continue;
      const m = numberMotion(now - n.born, now - n.bumped, n.drift);
      const at = project(n.x, n.y, n.z);
      const x = Math.round(at.x / unit + m.dx) * unit;
      const y = Math.round(at.y / unit + m.dy) * unit;
      n.element.style.transform = `translate(${x}px, ${y}px) translate(-50%, -100%) scale(${m.scale})`;
      n.element.style.opacity = String(m.opacity);
    }
  }

  clear(): void {
    for (const n of this.live) n.element?.remove();
    this.live.length = 0;
  }
}
