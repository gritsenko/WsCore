/**
 * Stands for the credit coin in HUD text: `Dom.setText` draws it as the coin icon. The city's
 * money is credits, not roubles.
 */
export const credit = '¤';

/** «1 250 ¤»: whole credits, thousands apart (a no-break space, so the sum never wraps). */
export function money(amount: number): string {
  const whole = Math.round(amount);
  const digits = String(Math.abs(whole)).replace(/\B(?=(\d{3})+$)/g, '\u00a0');
  return `${whole < 0 ? '−' : ''}${digits}\u00a0${credit}`;
}

/** «1:05» for what is left of a timer, rounded up so it reads 0:00 only when it is over. */
export function countdown(ms: number): string {
  const seconds = Math.max(0, Math.ceil(ms / 1000));
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
}

export interface OrderClock {
  /** `tip` while a delivery still earns the tip, `late` after the deadline. */
  phase: 'tip' | 'normal' | 'late';
  /** The countdown shown: to the end of the tip window, then to the deadline. */
  text: string;
  /** Share of the whole time limit left, 0..1 (the bar). */
  left: number;
  /** Where the tip window ends on that bar, counted the same way (0.3 by the rules). */
  tipEdge: number;
}

/**
 * An order's clock from the profile's two server times. The limit itself is not sent; the
 * tip window is its first 70 %, so the limit is the last 30 % stretched.
 */
export function orderClock(nowMs: number, tipMs: number, deadlineMs: number): OrderClock {
  const tail = Math.max(0, deadlineMs - tipMs);
  const limit = tail > 0 ? tail / 0.3 : Math.max(1, deadlineMs - nowMs);
  const left = Math.min(1, Math.max(0, (deadlineMs - nowMs) / limit));
  const tipEdge = Math.min(1, tail / limit);
  if (nowMs >= deadlineMs) return { phase: 'late', text: countdown(0), left: 0, tipEdge };
  if (nowMs < tipMs) return { phase: 'tip', text: countdown(tipMs - nowMs), left, tipEdge };
  return { phase: 'normal', text: countdown(deadlineMs - nowMs), left, tipEdge };
}

/** «серия 3 · +15 %»: each clean delivery in a row adds 5 %, up to 50 %. */
export function streakBonus(streak: number): number {
  return Math.min(50, Math.max(0, streak) * 5);
}
