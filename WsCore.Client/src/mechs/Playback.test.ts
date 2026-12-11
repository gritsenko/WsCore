import { describe, expect, it } from 'vitest';
import { Playback } from './Playback';

describe('playback', () => {
  it('advances steadily across irregular packet arrivals', () => {
    const playback = new Playback();
    const extraDelay = [0, 27, 4, 33, 5, 0];
    let packet = 0;
    let previous = NaN;

    for (let frame = 0; frame <= 1500; frame += 16) {
      while (packet * 66 + extraDelay[packet % extraDelay.length] <= frame) {
        const time = packet * 66;
        const arrival = time + extraDelay[packet % extraDelay.length];
        expect(playback.observe(time, arrival)).toBe(true);
        packet++;
      }

      const time = playback.renderTime(frame);
      if (frame >= 250) {
        // A packet arrival must not make the playhead jump to chase the newest frame.
        expect(time - previous).toBeGreaterThan(15);
        expect(time - previous).toBeLessThan(17);
      }
      previous = time;
    }
  });

  it('restarts playback after reconnecting to a new simulation clock', () => {
    const playback = new Playback();
    playback.observe(5000, 1000);
    playback.renderTime(1100);
    expect(playback.observe(4999, 1120)).toBe(false);
    playback.reset();
    expect(playback.observe(0, 3000)).toBe(true);
    expect(playback.renderTime(3000)).toBeLessThan(0);
  });
});
