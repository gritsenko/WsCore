/**
 * When we may write again in each channel with slow mode on (server
 * `ModerationService.CheckCanSend`): the wait starts when our own message arrives — from
 * this tab or another of ours — and a refusal from the server (`slow_mode`, with the time
 * left) corrects it. Admins are not held to it; the caller does not record for them.
 * Pure (time is passed in), so it is unit-tested directly.
 */
export class SlowModeTracker {
  private readonly until = new Map<string, number>();

  /** Our message reached the channel at `nowMs`; slow mode there is `intervalSeconds`. */
  sent(roomId: string, intervalSeconds: number, nowMs: number): void {
    if (intervalSeconds > 0) this.until.set(roomId, nowMs + intervalSeconds * 1000);
  }

  /** The server refused a message: `waitSeconds` left. */
  refused(roomId: string, waitSeconds: number, nowMs: number): void {
    if (waitSeconds > 0) this.until.set(roomId, nowMs + waitSeconds * 1000);
  }

  /** How long until we may write in the channel (0 = now). */
  waitMs(roomId: string, nowMs: number): number {
    const until = this.until.get(roomId);
    if (until === undefined) return 0;
    if (until <= nowMs) {
      this.until.delete(roomId);
      return 0;
    }
    return until - nowMs;
  }

  /** Slow mode was turned off / shortened: forget what no longer applies. */
  limit(roomId: string, intervalSeconds: number, nowMs: number): void {
    const until = this.until.get(roomId);
    if (until !== undefined && until > nowMs + intervalSeconds * 1000)
      this.until.set(roomId, nowMs + intervalSeconds * 1000);
  }
}

/** "10 с", "1 мин", "5 мин", "1 ч" — a slow-mode interval. */
export function formatInterval(seconds: number): string {
  if (seconds < 60) return `${seconds} с`;
  if (seconds < 3600) return `${Math.round(seconds / 60)} мин`;
  return `${Math.round(seconds / 3600)} ч`;
}

/** "0:07", "4:59" — a countdown. */
export function formatCountdown(ms: number): string {
  const total = Math.ceil(ms / 1000);
  const minutes = Math.floor(total / 60);
  const seconds = total % 60;
  return `${minutes}:${seconds.toString().padStart(2, '0')}`;
}

/** The intervals a channel may have (server `ModerationService.SlowModeChoices`). */
export const SLOW_MODE_CHOICES = [0, 10, 30, 60, 300, 900, 3600];
