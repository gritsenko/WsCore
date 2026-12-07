import type { ProfileCooldownEvent } from './protocol/ProfileCooldownEvent';

/**
 * Where one kind of profile change (the name, the avatar) stands in its escalating
 * cooldown (server `ChangeCooldown`): the first change of a streak is free, then the wait
 * doubles with every change up to a day; a wait that ran out and stayed unused for as
 * long again ends the streak. Times are on `Date.now()`.
 */
export interface ChangeCooldown {
  /** A change is allowed from then on. */
  allowedAtMs: number;
  /** The wait a change made before `resetAtMs` starts. */
  nextMs: number;
  /** The streak ends then: a later change starts the base wait. */
  resetAtMs: number;
}

export interface ProfileCooldowns {
  /** The first wait of a streak (0 = no limit). */
  baseMs: number;
  name: ChangeCooldown;
  avatar: ChangeCooldown;
}

/** The server's numbers (seconds from when it was sent) as times on `nowMs`. */
export function fromEvent(msg: ProfileCooldownEvent, nowMs: number): ProfileCooldowns {
  const at = (seconds: number) => nowMs + Math.max(0, seconds) * 1000;
  return {
    baseMs: Math.max(0, msg.baseSeconds) * 1000,
    name: {
      allowedAtMs: at(msg.nameWaitSeconds),
      nextMs: msg.nameNextSeconds * 1000,
      resetAtMs: at(msg.nameResetSeconds),
    },
    avatar: {
      allowedAtMs: at(msg.avatarWaitSeconds),
      nextMs: msg.avatarNextSeconds * 1000,
      resetAtMs: at(msg.avatarResetSeconds),
    },
  };
}

/** How long until a change is allowed (0 = now). */
export function waitMs(cooldown: ChangeCooldown, nowMs: number): number {
  return Math.max(0, cooldown.allowedAtMs - nowMs);
}

/** The wait a change made at `nowMs` would start. */
export function nextWaitMs(
  cooldowns: ProfileCooldowns,
  cooldown: ChangeCooldown,
  nowMs: number
): number {
  return nowMs >= cooldown.resetAtMs ? cooldowns.baseMs : cooldown.nextMs;
}

/** "12 мин", "1 ч 20 мин", "24 ч" — whole minutes, rounded up (never "0 мин"). */
export function formatWait(ms: number): string {
  const minutes = Math.max(1, Math.ceil(ms / 60000));
  if (minutes < 60) return `${minutes} мин`;
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return rest ? `${hours} ч ${rest} мин` : `${hours} ч`;
}

/**
 * The line under a control: when it can be changed again, or — if it can now — how long
 * the change will lock it. Empty when there is no limit.
 */
export function describeCooldown(
  cooldowns: ProfileCooldowns | null,
  kind: 'name' | 'avatar',
  nowMs: number
): string {
  if (!cooldowns || cooldowns.baseMs <= 0) return '';
  const cooldown = cooldowns[kind];
  const wait = waitMs(cooldown, nowMs);
  const what = kind === 'name' ? 'Имя' : 'Аватар';
  if (wait > 0) return `${what} можно будет сменить через ${formatWait(wait)}`;
  return `После смены следующая — не раньше чем через ${formatWait(nextWaitMs(cooldowns, cooldown, nowMs))}`;
}
