import { describe, expect, it } from 'vitest';
import { WalkerState } from '../CityBridge';
import { carRadius } from '../Driving';
import { VoxelModel } from '../../voxel/VoxelModel';
import { CarLook, carMesh, carModel, damageStep, playerLook, trafficPaint } from './CarModel';
import { carPaints } from './Paint';
import { voxelSize } from './CityWorld';
import { M } from './Materials';
import { markerMesh, MarkerIcon } from './MarkerModel';
import {
  walkerFacing,
  walkerLooks,
  walkerMesh,
  walkerModel,
  walkerPose,
  WalkerPose,
} from './WalkerModel';

const count = (model: VoxelModel, material?: number) =>
  model.data.reduce((sum, voxel) => sum + (material ? +(voxel === material) : +(voxel !== 0)), 0);
const bounds = (positions: Float32Array, axis: number) => {
  const values = positions.filter((_, i) => i % 3 === axis);
  return [Math.min(...values), Math.max(...values)];
};

describe('voxel city cars', () => {
  const looks = [CarLook.Taxi, CarLook.Van, CarLook.Sports, CarLook.Civilian];

  it('builds every car centred, on its wheels, about the size of the collision circle', () => {
    for (const look of looks) {
      const mesh = carMesh(look, 0xf2b632);
      const [minX, maxX] = bounds(mesh.positions, 0);
      const [minY] = bounds(mesh.positions, 1);
      const [minZ, maxZ] = bounds(mesh.positions, 2);
      expect(minX).toBeCloseTo(-maxX, 2);
      expect(minZ).toBeCloseTo(-maxZ, 2);
      expect(minY).toBeCloseTo(0, 2);
      expect(maxX).toBeLessThanOrEqual(carRadius);
      expect(maxZ).toBeLessThanOrEqual(carRadius + 0.65);
    }
  });

  it('makes the three cars tell apart: the van tall, the sports car low with a spoiler', () => {
    const [taxi, van, sports, civilian] = looks.map(look => carModel(look));
    expect(van.sy).toBeGreaterThan(taxi.sy);
    expect(sports.sy).toBeLessThan(taxi.sy);
    expect(count(sports, M.Spoiler)).toBeGreaterThan(0);
    // Only the taxi has the sign and the checkers; traffic has neither.
    expect(count(taxi, M.TaxiSign)).toBeGreaterThan(0);
    for (const model of [van, sports, civilian]) expect(count(model, M.TaxiSign)).toBe(0);
    expect(count(civilian, M.CheckerBlack)).toBe(0);
  });

  it('batters a car more with each damage step, the same way every time', () => {
    for (const look of looks) {
      const whole = carModel(look, 0);
      const worn = carModel(look, 1);
      const wrecked = carModel(look, 2);
      expect(count(worn, M.CarScorch)).toBeGreaterThan(0);
      expect(count(wrecked, M.CarScorch)).toBeGreaterThan(count(worn, M.CarScorch));
      expect(count(worn, M.CarGlassCracked)).toBeGreaterThan(0);
      expect(count(wrecked)).toBeLessThan(count(whole));
      expect(carModel(look, 2).data).toEqual(wrecked.data);
    }
  });

  it('steps the damage at 35 % and 70 %', () => {
    expect([0, 34, 35, 69, 70, 100, undefined].map(damageStep)).toEqual([0, 0, 1, 1, 2, 2, 0]);
  });

  it('keeps one mesh per look, colour and damage step', () => {
    expect(carMesh(CarLook.Van, 0xd2463a, 1)).toBe(carMesh(CarLook.Van, 0xd2463a, 1));
    expect(carMesh(CarLook.Van, 0xd2463a, 1)).not.toBe(carMesh(CarLook.Van, 0xd2463a, 2));
    expect(carMesh(CarLook.Van, 0xd2463a)).not.toBe(carMesh(CarLook.Van, 0x3f6fd0));
  });

  it('draws unknown models as the taxi and traffic in paints no driver has', () => {
    expect(playerLook(undefined)).toBe(CarLook.Taxi);
    expect(playerLook(7)).toBe(CarLook.Taxi);
    expect(playerLook(2)).toBe(CarLook.Sports);
    for (let color = 0; color < 20; color++)
      expect(carPaints as readonly number[]).not.toContain(trafficPaint(color));
  });
});

describe('voxel city pedestrians', () => {
  it('builds a figure 3 × 7 × 2 voxels, standing on the ground', () => {
    const model = walkerModel(0, WalkerPose.Stand);
    let [minX, maxX, maxY, minZ, maxZ] = [9, 0, 0, 9, 0];
    for (let z = 0; z < model.sz; z++)
      for (let y = 0; y < model.sy; y++)
        for (let x = 0; x < model.sx; x++) {
          if (!model.get(x, y, z)) continue;
          minX = Math.min(minX, x);
          maxX = Math.max(maxX, x);
          maxY = Math.max(maxY, y);
          minZ = Math.min(minZ, z);
          maxZ = Math.max(maxZ, z);
        }
    expect([maxX - minX + 1, maxY + 1, maxZ - minZ + 1]).toEqual([3, 7, 2]);
    const mesh = walkerMesh(0, WalkerPose.Stand);
    expect(bounds(mesh.positions, 1)[0]).toBeCloseTo(0, 2);
    expect(bounds(mesh.positions, 1)[1]).toBeCloseTo(7 * voxelSize, 1);
  });

  it('has a pose for every state: two steps, standing, lying, hailing', () => {
    expect(walkerPose(WalkerState.Walking, 0)).not.toBe(walkerPose(WalkerState.Walking, 1));
    expect(walkerPose(WalkerState.Walking, 0)).toBe(walkerPose(WalkerState.Walking, 2));
    expect(walkerPose(WalkerState.Standing, 5)).toBe(WalkerPose.Stand);
    expect(walkerPose(WalkerState.KnockedDown, 5)).toBe(WalkerPose.Down);
    expect(walkerPose(WalkerState.WaitingForTaxi, 5)).toBe(WalkerPose.Hail);
    const poses = [
      WalkerPose.Stand,
      WalkerPose.StepLeft,
      WalkerPose.StepRight,
      WalkerPose.Down,
      WalkerPose.Hail,
    ].map(pose => walkerModel(1, pose));
    expect(new Set(poses.map(model => model.data.join(''))).size).toBe(5);
    // Lying: low and long. Hailing: an arm above the head.
    expect(poses[3].sy).toBe(2);
    expect(count(poses[3])).toBe(count(poses[0]));
    expect(count(poses[4])).toBeGreaterThan(count(poses[0]));
  });

  it('takes any look number and faces one of four ways', () => {
    expect(walkerMesh(walkerLooks.length + 1, WalkerPose.Stand)).toBe(
      walkerMesh(1, WalkerPose.Stand)
    );
    expect(walkerMesh(255, WalkerPose.Stand).positions.length).toBeGreaterThan(0);
    expect(walkerFacing(0.3)).toBe(0);
    expect(walkerFacing(1.4)).toBeCloseTo(Math.PI / 2);
    expect(walkerFacing(-2.9)).toBeCloseTo(-Math.PI);
  });
});

describe('voxel city markers', () => {
  it('meshes an icon for a passenger, a parcel and the destination', () => {
    for (const icon of [MarkerIcon.Passenger, MarkerIcon.Parcel, MarkerIcon.Destination]) {
      const mesh = markerMesh(icon);
      expect(mesh.indices.length).toBeGreaterThan(0);
      const [minX, maxX] = bounds(mesh.positions, 0);
      expect(minX).toBeCloseTo(-maxX, 2);
    }
  });
});
