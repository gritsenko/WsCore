import { describe, expect, it } from 'vitest';
import { ProfileCooldownEvent } from './protocol/ProfileCooldownEvent';
import { describeCooldown, formatWait, fromEvent, nextWaitMs, waitMs } from './ProfileCooldown';

const MIN = 60_000;

function event(fields: Partial<ProfileCooldownEvent>): ProfileCooldownEvent {
  return Object.assign(new ProfileCooldownEvent(), { baseSeconds: 300 }, fields);
}

describe('ProfileCooldown', () => {
  it('formats waits in whole minutes, rounded up', () => {
    expect(formatWait(1)).toBe('1 мин');
    expect(formatWait(5 * MIN)).toBe('5 мин');
    expect(formatWait(5 * MIN + 1)).toBe('6 мин');
    expect(formatWait(80 * MIN)).toBe('1 ч 20 мин');
    expect(formatWait(24 * 60 * MIN)).toBe('24 ч');
  });

  it('turns the server seconds into times and counts down', () => {
    const c = fromEvent(
      event({ nameWaitSeconds: 120, nameNextSeconds: 600, nameResetSeconds: 420 }),
      1000
    );
    expect(waitMs(c.name, 1000)).toBe(2 * MIN);
    expect(waitMs(c.name, 1000 + 3 * MIN)).toBe(0);
    expect(waitMs(c.avatar, 1000)).toBe(0);
  });

  it('the next wait falls back to the base one once the streak is over', () => {
    const c = fromEvent(event({ nameNextSeconds: 600, nameResetSeconds: 420 }), 0);
    expect(nextWaitMs(c, c.name, 7 * MIN - 1)).toBe(10 * MIN);
    expect(nextWaitMs(c, c.name, 7 * MIN)).toBe(5 * MIN);
  });

  it('describes when to change again, or what a change will lock', () => {
    const c = fromEvent(
      event({ nameWaitSeconds: 690, avatarNextSeconds: 1200, avatarResetSeconds: 2400 }),
      0
    );
    expect(describeCooldown(c, 'name', 0)).toBe('Имя можно будет сменить через 12 мин');
    expect(describeCooldown(c, 'avatar', 0)).toBe(
      'После смены следующая — не раньше чем через 20 мин'
    );
    expect(describeCooldown(null, 'name', 0)).toBe('');
    expect(describeCooldown(fromEvent(event({ baseSeconds: 0 }), 0), 'name', 0)).toBe('');
  });
});
