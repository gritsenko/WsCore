import { remainder } from '../Motion';
import type { MechState, ShotState } from './Wire';

export interface MechPose {
  x: number;
  z: number;
  vx: number;
  vz: number;
  legs: number;
  torso: number;
}

export const newPose = (): MechPose => ({ x: 0, z: 0, vx: 0, vz: 0, legs: 0, torso: 0 });

/** A jump longer than this between two frames is a respawn: no sliding across the map. */
const teleport = 8;

/** One mech's recent frames, played back at a time in the past (interpolated). */
export class MechSnapshots {
  private readonly samples: { time: number; pose: MechPose }[] = [];

  push(time: number, m: MechState): void {
    const last = this.samples[this.samples.length - 1];
    if (last && time <= last.time) return;
    if (last && Math.hypot(m.x - last.pose.x, m.z - last.pose.z) > teleport)
      this.samples.length = 0;
    this.samples.push({
      time,
      pose: { x: m.x, z: m.z, vx: m.vx, vz: m.vz, legs: m.legs, torso: m.torso },
    });
    if (this.samples.length > 16) this.samples.shift();
  }

  get empty(): boolean {
    return this.samples.length === 0;
  }

  sample(time: number, out: MechPose): void {
    const s = this.samples;
    while (s.length > 2 && s[1].time <= time) s.shift();
    const [a, b] = s;
    if (!a) return;
    if (!b || time <= a.time || !Number.isFinite(time)) {
      Object.assign(out, (b && time >= b.time ? b : a).pose);
      return;
    }
    if (time >= b.time) {
      Object.assign(out, b.pose);
      return;
    }
    const f = (time - a.time) / (b.time - a.time);
    out.x = a.pose.x + (b.pose.x - a.pose.x) * f;
    out.z = a.pose.z + (b.pose.z - a.pose.z) * f;
    out.vx = a.pose.vx + (b.pose.vx - a.pose.vx) * f;
    out.vz = a.pose.vz + (b.pose.vz - a.pose.vz) * f;
    out.legs = a.pose.legs + remainder(b.pose.legs - a.pose.legs) * f;
    out.torso = a.pose.torso + remainder(b.pose.torso - a.pose.torso) * f;
  }
}

export interface ShotTrack {
  id: number;
  kind: number;
  /** Where it was in the first frame that showed it, and when (server time). */
  x: number;
  z: number;
  time: number;
  angle: number;
  speed: number;
  /** The last frame it was in. */
  lastSeen: number;
}

/**
 * Shots fly straight at a known speed, so a shot is drawn from the first frame it was in,
 * moved along its line to any time — no need to interpolate between frames.
 */
export class ShotTracks {
  readonly tracks = new Map<number, ShotTrack>();

  update(time: number, shots: readonly ShotState[], speedOf: (kind: number) => number): void {
    for (const shot of shots) {
      const track = this.tracks.get(shot.id);
      if (track && track.kind === shot.kind) {
        track.lastSeen = time;
        continue;
      }
      this.tracks.set(shot.id, {
        id: shot.id,
        kind: shot.kind,
        x: shot.x,
        z: shot.z,
        time,
        angle: shot.angle,
        speed: speedOf(shot.kind),
        lastSeen: time,
      });
    }
  }

  /** Where a shot is at a time (server ms); null once it is gone by then. */
  at(track: ShotTrack, time: number): { x: number; z: number } | null {
    // Before its first frame it was on its way from the muzzle (one frame back is enough).
    if (time < track.time - 80 || time > track.lastSeen + 70) return null;
    const t = (time - track.time) / 1000;
    return {
      x: track.x + Math.sin(track.angle) * track.speed * t,
      z: track.z - Math.cos(track.angle) * track.speed * t,
    };
  }

  /** Forgets shots last seen before this time. */
  prune(time: number): void {
    for (const [id, track] of this.tracks) if (track.lastSeen < time - 400) this.tracks.delete(id);
  }

  clear(): void {
    this.tracks.clear();
  }
}
