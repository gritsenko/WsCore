import { describe, expect, it } from 'vitest';
import { carBearing, renderCar, snapPixel } from './CarVoxels';

const cameraLength = Math.hypot(62, 24);
const stamp = (bearing: number) =>
  renderCar(bearing, 0.13, 0xf6b840, 62 / cameraLength, 24 / cameraLength);

describe('voxel cars', () => {
  it('uses the same physical raster positions when the car moves along the screen', () => {
    for (const width of [206, 207]) {
      for (const position of [-7.32, -0.5, 0, 0.17, 6.29]) {
        expect(Number.isInteger(width / 2 + snapPixel(position, width))).toBe(true);
        expect(snapPixel(position + 1, width) - snapPixel(position, width)).toBe(1);
      }
    }
  });

  it('keeps the same silhouette within a bearing and wraps angles cleanly', () => {
    const bearing = carBearing(Math.PI / 4);
    expect(carBearing(Math.PI / 4 + 0.01)).toBe(bearing);
    expect(carBearing(Math.PI / 4 - 2 * Math.PI)).toBe(bearing);
    expect(stamp(bearing).pixels).toEqual(stamp(carBearing(Math.PI / 4 + 0.01)).pixels);
    expect(stamp(bearing).pixels).not.toEqual(stamp(carBearing(Math.PI / 2)).pixels);
  });

  it('renders occupied cells with multiple depths and leaves the border transparent', () => {
    for (const angle of [0, 8, 16, 32, 48, 63]) {
      const { pixels, size } = stamp(angle);
      const depth = pixels.filter((_, index) => index % 4 === 3);
      expect(depth.filter(value => value > 0).length).toBeGreaterThan(150);
      expect(new Set(depth).size).toBeGreaterThan(10);
      expect(depth.slice(0, size).every(value => value === 0)).toBe(true);
      expect(depth.slice(-size).every(value => value === 0)).toBe(true);
    }
  });
});
