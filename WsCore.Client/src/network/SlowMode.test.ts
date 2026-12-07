import { describe, expect, it } from 'vitest';
import { SlowModeTracker, formatCountdown, formatInterval } from './SlowMode';

describe('SlowModeTracker', () => {
  it('holds after our message for the interval, per channel', () => {
    const t = new SlowModeTracker();
    t.sent('lobby', 10, 1000);
    expect(t.waitMs('lobby', 1000)).toBe(10_000);
    expect(t.waitMs('lobby', 7000)).toBe(4000);
    expect(t.waitMs('other', 7000)).toBe(0);
    expect(t.waitMs('lobby', 11_000)).toBe(0);
  });

  it('takes the time left from a refusal, and nothing when the channel has no slow mode', () => {
    const t = new SlowModeTracker();
    t.sent('free', 0, 0);
    expect(t.waitMs('free', 0)).toBe(0);
    t.refused('lobby', 6, 0);
    expect(t.waitMs('lobby', 1000)).toBe(5000);
  });

  it('a shortened or switched-off slow mode shortens the wait', () => {
    const t = new SlowModeTracker();
    t.sent('lobby', 300, 0);
    t.limit('lobby', 10, 1000);
    expect(t.waitMs('lobby', 1000)).toBe(10_000);
    t.limit('lobby', 0, 2000);
    expect(t.waitMs('lobby', 2000)).toBe(0);
  });

  it('formats intervals and countdowns', () => {
    expect([10, 30, 60, 300, 900, 3600].map(formatInterval)).toEqual([
      '10 с',
      '30 с',
      '1 мин',
      '5 мин',
      '15 мин',
      '1 ч',
    ]);
    expect(formatCountdown(6500)).toBe('0:07');
    expect(formatCountdown(299_000)).toBe('4:59');
  });
});
