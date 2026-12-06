export const citySlug = 'voxel-city';
export const cityBridgeSource = 'wscore-city';
export const cityTimedSnapshotsFlag = 32;

export enum DriveKey {
  Forward = 1,
  Reverse = 2,
  Right = 4,
  Left = 8,
  Handbrake = 16,
}

export interface CityCar {
  clientId: number;
  name: string | null;
  x: number;
  z: number;
  heading: number;
  speed: number;
  /** Paint index given by the server (absent from servers before it was added). */
  color?: number;
}

export interface CityState {
  clientId: number;
  cars: CityCar[];
  serverTimeMs?: number;
}
