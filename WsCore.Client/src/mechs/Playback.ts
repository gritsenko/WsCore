import { ServerClock } from '../utils/SnapshotInterpolation';

/** One server-time playhead for every mech, including the one the camera follows. */
export class Playback {
  private readonly clock = new ServerClock();
  private latest = -Infinity;
  private cursor = NaN;
  private previousFrame = NaN;

  reset(): void {
    this.clock.reset();
    this.latest = -Infinity;
    this.cursor = this.previousFrame = NaN;
  }

  observe(serverTime: number, arrival: number): boolean {
    if (!(serverTime > this.latest)) return false;
    this.clock.observe(serverTime, arrival);
    this.latest = serverTime;
    return true;
  }

  /** The server's time right now, as far as the arrivals tell (NaN before the first frame). */
  serverNow(now: number): number {
    return this.clock.now(now);
  }

  renderTime(now: number): number {
    const goal = this.clock.now(now) - this.clock.remoteDelayMs();
    if (!Number.isFinite(goal)) return NaN;
    if (Number.isNaN(this.cursor)) {
      this.cursor = goal;
    } else {
      const elapsed = Math.max(0, now - this.previousFrame);
      // Arrival jitter can move the clock estimate. Ease the playback rate instead
      // of moving a car backwards or jumping it forward with the new estimate.
      const rate = Math.min(1.05, Math.max(0.95, 1 + (goal - this.cursor - elapsed) / 400));
      this.cursor = Math.min(this.latest, this.cursor + elapsed * rate);
    }
    this.previousFrame = now;
    return this.cursor;
  }
}
