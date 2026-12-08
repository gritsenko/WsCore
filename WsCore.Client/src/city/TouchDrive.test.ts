import { describe, expect, it } from 'vitest';
import { DriveKey } from './net/Wire';
import { stickKeys, throttleShare, type GroundAxes, type StickMemory } from './TouchDrive';
import { skidStrength, markSlip } from './render/SkidMarks';
import { placeName, passenger, portraitCount } from './hud/Streets';
import { cityUnit, frameRows } from './hud/CityArt';

/** The camera straight from the south: screen right = +x, screen up = −z (north). */
const north: GroundAxes = { rightX: 1, rightZ: 0, upX: 0, upZ: -1 };
const memory = (): StickMemory => ({ steer: 0 });
const has = (keys: number, key: DriveKey) => (keys & key) !== 0;

describe('city touch steering', () => {
  it('gives nothing while the stick is not held', () => {
    expect(stickKeys(0, 0, north, 0, 10, memory())).toBe(0);
  });

  it('drives where the stick points: straight on, or turning towards it', () => {
    // Heading 0 is north; the stick up = north.
    expect(stickKeys(0, 1, north, 0, 10, memory())).toBe(DriveKey.Forward);
    const right = stickKeys(1, 0, north, 0, 10, memory());
    expect(has(right, DriveKey.Forward) && has(right, DriveKey.Right)).toBe(true);
    const left = stickKeys(-0.7, 0.7, north, 0, 10, memory());
    expect(has(left, DriveKey.Left)).toBe(true);
    // A short push only steers.
    expect(stickKeys(0.3, 0, north, 0, 10, memory())).toBe(DriveKey.Right);
    expect(throttleShare).toBeLessThan(0.5);
  });

  it('keeps steering past the start threshold until nearly lined up (no flicker)', () => {
    const m = memory();
    // 0.08 rad off: not enough to start turning…
    expect(has(stickKeys(Math.sin(0.08), Math.cos(0.08), north, 0, 10, m), DriveKey.Right)).toBe(
      false
    );
    // …but enough to keep turning once started.
    stickKeys(1, 0, north, 0, 10, m);
    expect(has(stickKeys(Math.sin(0.08), Math.cos(0.08), north, 0, 10, m), DriveKey.Right)).toBe(
      true
    );
    expect(stickKeys(Math.sin(0.02), Math.cos(0.02), north, 0, 10, m)).toBe(DriveKey.Forward);
  });

  it('backs a slow car up rear first, and brakes a fast one', () => {
    // Pointing south from a car facing north: back up.
    expect(stickKeys(0, -1, north, 0, 0, memory())).toBe(DriveKey.Reverse);
    // South-south-west, slow: the rear swings west — as in a real car, the wheel turns left.
    const back = stickKeys(-0.5, -1, north, 0, 0, memory());
    expect(has(back, DriveKey.Reverse) && has(back, DriveKey.Left)).toBe(true);
    // Fast: brake, and steer towards the way.
    const brake = stickKeys(-0.5, -1, north, 0, 20, memory());
    expect(has(brake, DriveKey.Reverse) && has(brake, DriveKey.Left)).toBe(true);
  });

  it('follows the camera: up on the screen is wherever the view looks', () => {
    // A camera turned to look east: screen up = +x, screen right = +z.
    const east: GroundAxes = { rightX: 0, rightZ: 1, upX: 1, upZ: 0 };
    expect(stickKeys(0, 1, east, Math.PI / 2, 10, memory())).toBe(DriveKey.Forward);
  });
});

describe('city tyre marks', () => {
  it('marks only a slide or a locked rear', () => {
    expect(skidStrength(30, 0, false)).toEqual({ rear: 0, front: 0 });
    expect(skidStrength(30, markSlip * 0.9, false).rear).toBe(0);
    expect(skidStrength(30, -6, false).rear).toBeGreaterThan(0.4);
    expect(skidStrength(30, 20, false)).toEqual({ rear: 1, front: 0.7 });
    expect(skidStrength(10, 0, true).rear).toBeGreaterThan(0);
    expect(skidStrength(1, 0, true).rear).toBe(0);
  });
});

describe('city streets and passengers', () => {
  const layout = { roadCenters: [-84, -28, 28, 84], roadWidth: 20, sidewalk: 3.5 };

  it('names a crossing by both roads and a spot along a street by its number', () => {
    expect(placeName(-28, 28, layout).replace(/\s/g, ' ')).toBe('Неоновый пр. / Сигнальная ул.');
    expect(placeName(0, -28 - 12, layout)).toMatch(/^Ул\.\sСмога,\s\d+$/);
    const north = placeName(0, -28 - 12, layout);
    const south = placeName(0, -28 + 12, layout);
    // Odd on one side, even on the other.
    expect(Number(north.split(/,\s/)[1]) % 2).not.toBe(Number(south.split(/,\s/)[1]) % 2);
    expect(placeName(84 + 12, 0, layout)).toMatch(/^Кислотный\sпр\.,\s\d+$/);
  });

  it('gives every order the same passenger on every page', () => {
    expect(passenger(17)).toEqual(passenger(17));
    for (let id = 0; id < 40; id++) {
      const rider = passenger(id);
      expect(rider.portrait).toBeLessThan(portraitCount);
      expect(rider.name).toBeTruthy();
    }
    expect(passenger(3).name).not.toBe(passenger(11).name);
  });
});

describe('city hud art', () => {
  it('sizes the HUD unit in whole device pixels, bigger on dense and big screens', () => {
    expect(cityUnit(1, 640)).toBe(1);
    expect(cityUnit(1, 800)).toBe(2);
    expect(cityUnit(1, 1440)).toBe(3);
    expect(cityUnit(2, 375)).toBe(3);
    expect(cityUnit(3, 390)).toBe(4);
    expect(Number.isInteger(cityUnit(1.5, 700))).toBe(true);
  });

  it('draws a frame with an outline, cut corners and rivets', () => {
    const rows = frameRows(24, 6, 1, true);
    expect(rows).toHaveLength(24);
    expect(rows.every(row => row.length === 24)).toBe(true);
    expect(rows[0][0]).toBe('.');
    expect(rows[0][5]).toBe('o');
    expect(rows[2][2]).toBe('w');
    expect(rows[12][12]).toBe('f');
    expect(frameRows(16, 4, 2, false).join('')).not.toMatch(/[vw]/);
  });
});
