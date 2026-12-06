/**
 * The minimap looks at the district the way the game's camera does: turned 45°, so "up" on
 * the map is "up" on the screen. The square district becomes a diamond that fills the map.
 */
export function toMinimap(
  x: number,
  z: number,
  size: number,
  limit: number
): { x: number; y: number } {
  const scale = size / (4 * limit);
  return { x: size / 2 + (x - z) * scale, y: size / 2 + (x + z) * scale };
}

/** The world point under a minimap pixel's centre (the inverse of `toMinimap`). */
export function fromMinimap(
  px: number,
  py: number,
  size: number,
  limit: number
): { x: number; z: number } {
  const scale = size / (4 * limit);
  const a = (px - size / 2) / scale;
  const b = (py - size / 2) / scale;
  return { x: (a + b) / 2, z: (b - a) / 2 };
}

export interface MapBox {
  x: number;
  z: number;
  width: number;
  depth: number;
}

export interface MapLayout {
  limit: number;
  roadCenters: readonly number[];
  roadWidth: number;
  buildings: readonly MapBox[];
  garage: { minX: number; maxX: number; minZ: number; maxZ: number };
}

export type Terrain = 'outside' | 'ground' | 'road' | 'building' | 'garage';

/** What the map shows at a world point. */
export function terrainAt(x: number, z: number, map: MapLayout): Terrain {
  if (Math.abs(x) > map.limit || Math.abs(z) > map.limit) return 'outside';
  const { garage } = map;
  if (x >= garage.minX && x < garage.maxX && z >= garage.minZ && z < garage.maxZ) return 'garage';
  for (const box of map.buildings) {
    if (Math.abs(x - box.x) <= box.width / 2 && Math.abs(z - box.z) <= box.depth / 2)
      return 'building';
  }
  const half = map.roadWidth / 2;
  for (const road of map.roadCenters) {
    if (Math.abs(x - road) < half || Math.abs(z - road) < half) return 'road';
  }
  return 'ground';
}
