import { ServerClock } from '../utils/SnapshotInterpolation';

export interface CarPose {
  x: number;
  z: number;
  heading: number;
  speed: number;
  /** Sideways speed (a drift), + to the car's right. */
  slip?: number;
}

interface CarSample {
  time: number;
  pose: CarPose;
}

/** One server-time playhead for every car, including the car the camera follows. */
export class CityPlayback {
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

export class CarSnapshots {
  private readonly samples: CarSample[] = [];

  push(time: number, pose: CarPose): void {
    this.samples.push({ time, pose });
    if (this.samples.length > 12) this.samples.shift();
  }

  sample(time: number, pose: CarPose): void {
    const samples = this.samples;
    while (samples.length > 1 && samples[1].time <= time) samples.shift();
    const [a, b] = samples;
    if (!a) return;
    if (!b || time <= a.time || !Number.isFinite(time)) {
      pose.x = a.pose.x;
      pose.z = a.pose.z;
      pose.heading = a.pose.heading;
      pose.speed = a.pose.speed;
      pose.slip = a.pose.slip ?? 0;
      return;
    }

    const f = (time - a.time) / (b.time - a.time);
    const turn = b.pose.heading - a.pose.heading;
    pose.x = a.pose.x + (b.pose.x - a.pose.x) * f;
    pose.z = a.pose.z + (b.pose.z - a.pose.z) * f;
    pose.heading = a.pose.heading + Math.atan2(Math.sin(turn), Math.cos(turn)) * f;
    pose.speed = a.pose.speed + (b.pose.speed - a.pose.speed) * f;
    const slip = a.pose.slip ?? 0;
    pose.slip = slip + ((b.pose.slip ?? 0) - slip) * f;
  }
}
