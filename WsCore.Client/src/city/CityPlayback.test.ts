import { describe, expect, it } from 'vitest';
import { CarSnapshots, CityPlayback } from './CityPlayback';

describe('city playback', () => {
  it('keeps constant-speed movement steady across irregular packet arrivals', () => {
    const playback = new CityPlayback();
    const car = new CarSnapshots();
    const pose = { x: 0, z: 0, heading: 0, speed: 0 };
    const extraDelay = [0, 27, 4, 33, 5, 0];
    let packet = 0;
    let previousX = 0;

    for (let frame = 0; frame <= 1500; frame += 16) {
      while (packet * 66 + extraDelay[packet % extraDelay.length] <= frame) {
        const time = packet * 66;
        const arrival = time + extraDelay[packet % extraDelay.length];
        expect(playback.observe(time, arrival)).toBe(true);
        car.push(time, { x: time * 0.02, z: 0, heading: 0, speed: 20 });
        packet++;
      }

      car.sample(playback.renderTime(frame), pose);
      if (frame >= 250) {
        // 20 m/s at 16 ms is 0.32 m per frame. A packet arrival must not cause
        // the abrupt change in per-frame motion produced by chasing the newest pose.
        expect(pose.x - previousX).toBeGreaterThan(0.3);
        expect(pose.x - previousX).toBeLessThan(0.34);
      }
      previousX = pose.x;
    }
  });

  it('turns across the angle seam and holds at the server position when packets stop', () => {
    const car = new CarSnapshots();
    car.push(0, { x: 9, z: 0, heading: Math.PI - 0.1, speed: 15 });
    car.push(66, { x: 10, z: 0, heading: -Math.PI + 0.1, speed: 0 });
    const pose = { x: 0, z: 0, heading: 0, speed: 0 };
    car.sample(33, pose);
    expect(pose.heading).toBeCloseTo(Math.PI);
    expect(pose.x).toBeCloseTo(9.5);
    car.sample(900, pose);
    expect(pose.x).toBe(10);
    expect(pose.speed).toBe(0);
  });

  it('restarts playback after reconnecting to a new simulation clock', () => {
    const playback = new CityPlayback();
    playback.observe(5000, 1000);
    playback.renderTime(1100);
    expect(playback.observe(4999, 1120)).toBe(false);
    playback.reset();
    expect(playback.observe(0, 3000)).toBe(true);
    expect(playback.renderTime(3000)).toBeLessThan(0);
  });
});
