import { describe, expect, it } from 'vitest';
import { carRadius } from '../Driving';
import { raceRules, raceTrack, trackData, TrackCollision } from './Track';

describe('race track', () => {
  it('measures the same as the server (CityRaceTests)', () => {
    expect(raceTrack.length).toBeCloseTo(618.862, 2);
    const at = raceTrack.at(100);
    expect(at.x).toBeCloseTo(69.2242, 3);
    expect(at.z).toBeCloseTo(-54.402, 3);
    expect(at.heading).toBeCloseTo(1.78676, 4);
    expect(at.index).toBe(49);
    const place = raceTrack.locate(10, -50);
    expect(place.index).toBe(20);
    expect(place.s).toBeCloseTo(40.7115, 3);
    expect(place.distance).toBeCloseTo(11.6431, 3);
    expect(raceTrack.depth(-30, -70)).toBeCloseTo(0.85144, 4);
  });

  it('has its walls at the half width, both ways round the lap', () => {
    for (let s = 0; s < raceTrack.length; s += 41) {
      const { x, z, heading, index } = raceTrack.at(s);
      const rx = Math.cos(heading);
      const rz = Math.sin(heading);
      expect(raceTrack.depth(x, z, index)).toBeLessThan(0);
      const edge = raceTrack.halfWidth - carRadius;
      expect(raceTrack.depth(x + rx * (edge + 0.5), z + rz * (edge + 0.5))).toBeGreaterThan(0);
      expect(raceTrack.depth(x - rx * (edge - 0.5), z - rz * (edge - 0.5), index)).toBeLessThan(0);
      expect(raceTrack.locate(x, z, index).s).toBeCloseTo(s, 1);
    }
    expect(raceTrack.ahead(raceTrack.length - 5, 5)).toBeCloseTo(10);
    expect(raceTrack.ahead(5, raceTrack.length - 5)).toBeCloseTo(-10);
  });

  it('collides the own car with the walls and the other cars', () => {
    const others = [{ x: 0, z: 0 }];
    const collision = new TrackCollision(raceTrack, () => others);
    const { x, z } = raceTrack.at(50);
    collision.follow(x, z);
    expect(collision.depth(x, z)).toBeLessThan(0);
    others[0] = { x: x + 1, z };
    expect(collision.depth(x, z)).toBeCloseTo(2 * carRadius - 1);
  });

  it('has the grid, the bonuses and the rules the server has', () => {
    expect(trackData.grid).toHaveLength(raceRules.capacity);
    expect(trackData.bonuses.length).toBeGreaterThan(0);
    expect(raceRules.weapons.map(w => w.id)).toEqual([0, 1, 2]);
    expect(raceRules.rewards[0]).toBeGreaterThan(raceRules.rewards[1]);
  });
});
