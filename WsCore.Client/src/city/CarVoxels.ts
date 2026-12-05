const angles = 64;
const tau = Math.PI * 2;
const cellSize = 0.18;
const bounds = [11, 8, 19] as const;
const [width, height, length] = bounds;
const volume = new Uint8Array(width * height * length);

enum Material {
  Body = 1,
  Glass,
  Tire,
  Trim,
  Headlight,
  Taillight,
  TaxiSign,
}

function fill(material: Material, from: number[], to: number[]): void {
  for (let z = from[2]; z <= to[2]; z++) {
    for (let y = from[1]; y <= to[1]; y++) {
      for (let x = from[0]; x <= to[0]; x++) volume[x + width * (y + height * z)] = material;
    }
  }
}

fill(Material.Trim, [1, 1, 1], [9, 2, 17]);
fill(Material.Body, [1, 2, 1], [9, 3, 17]);
fill(Material.Body, [2, 2, 0], [8, 3, 18]);
fill(Material.Body, [2, 4, 2], [8, 4, 16]);
fill(Material.Glass, [2, 4, 6], [8, 5, 12]);
fill(Material.Glass, [3, 6, 7], [7, 6, 11]);
fill(Material.Body, [3, 6, 8], [7, 6, 10]);
fill(Material.TaxiSign, [4, 7, 9], [6, 7, 9]);
fill(Material.Trim, [2, 1, 0], [8, 1, 0]);
fill(Material.Trim, [2, 1, 18], [8, 1, 18]);
for (const x of [0, 9]) {
  for (const z of [3, 13]) fill(Material.Tire, [x, 0, z], [x + 1, 2, z + 2]);
}
for (const x of [2, 7]) {
  fill(Material.Headlight, [x, 3, 0], [x + 1, 3, 0]);
  fill(Material.Taillight, [x, 3, 18], [x + 1, 3, 18]);
}

type Vector = readonly [number, number, number];

export function carBearing(heading: number): number {
  return ((Math.round((heading / tau) * angles) % angles) + angles) % angles;
}

export function snapPixel(coordinate: number, viewportSize: number): number {
  // An even-sized stamp is centered on a pixel edge, including in an odd-sized canvas.
  const phase = (viewportSize % 2) / 2;
  return Math.round(coordinate + phase) - phase;
}

/** Trace one camera ray through the occupied cells, returning its first visible face. */
function trace(
  origin: Vector,
  ray: Vector
): { material: number; depth: number; axis: number } | null {
  let enter = -Infinity;
  let exit = Infinity;
  let axis = 0;
  for (let i = 0; i < 3; i++) {
    if (ray[i] === 0) {
      if (origin[i] < 0 || origin[i] >= bounds[i]) return null;
      continue;
    }
    const a = -origin[i] / ray[i];
    const b = (bounds[i] - origin[i]) / ray[i];
    const near = Math.min(a, b);
    if (near > enter) {
      enter = near;
      axis = i;
    }
    exit = Math.min(exit, Math.max(a, b));
  }
  if (enter >= exit) return null;

  const cell = origin.map((value, i) => Math.floor(value + ray[i] * (enter + 0.00001)));
  const step = ray.map(Math.sign);
  const stride = ray.map(value => Math.abs(1 / value));
  const next = cell.map((value, i) =>
    ray[i] === 0 ? Infinity : (value + Number(step[i] > 0) - origin[i]) / ray[i]
  );
  while (cell.every((value, i) => value >= 0 && value < bounds[i])) {
    const material = volume[cell[0] + width * (cell[1] + height * cell[2])];
    if (material) return { material, depth: enter, axis };
    axis = next[0] < next[1] ? 0 : 1;
    if (next[2] < next[axis]) axis = 2;
    enter = next[axis];
    if (enter >= exit) return null;
    cell[axis] += step[axis];
    next[axis] += stride[axis];
  }
  return null;
}

const cameraDistance = 6;
const depthCenter = 128;
const depthSteps = 30;
export const voxelDepthEncoding = { center: depthCenter, steps: depthSteps };

export interface CarStamp {
  size: number;
  pixels: Uint8Array;
}

/** A fixed orthographic view of a 3D model. Alpha stores depth relative to the car's origin. */
export function renderCar(
  bearing: number,
  worldUnitsPerPixel: number,
  color: number,
  cameraY: number,
  cameraZ: number
): CarStamp {
  const extent = Math.hypot(width / 2, height, length / 2) * cellSize;
  const size = 2 * (Math.ceil(extent / worldUnitsPerPixel) + 1);
  const pixels = new Uint8Array(size * size * 4);
  const sin = Math.sin((bearing / angles) * tau);
  const cos = Math.cos((bearing / angles) * tau);
  const ray: Vector = [
    Math.abs(sin) < 1e-10 ? 0 : -sin * cameraZ,
    -cameraY,
    Math.abs(cos) < 1e-10 ? 0 : -cos * cameraZ,
  ];
  const palette = [0, color, 0x354752, 0x171b1d, 0x454947, 0xffe6ad, 0xe94e3d, 0xf0d382];
  for (let y = 0; y < size; y++) {
    const vertical = (y + 0.5 - size / 2) * worldUnitsPerPixel;
    const worldY = vertical * cameraZ + cameraDistance * cameraY;
    const worldZ = -vertical * cameraY + cameraDistance * cameraZ;
    for (let x = 0; x < size; x++) {
      const worldX = (x + 0.5 - size / 2) * worldUnitsPerPixel;
      const hit = trace(
        [
          (cos * worldX + sin * worldZ) / cellSize + width / 2,
          worldY / cellSize,
          (-sin * worldX + cos * worldZ) / cellSize + length / 2,
        ],
        ray
      );
      if (!hit) continue;

      const rgb = palette[hit.material];
      const shade = hit.axis === 1 ? 1 : hit.axis === 0 ? 0.72 : 0.85;
      const index = (x + size * y) * 4;
      pixels[index] = Math.round(((rgb >> 16) & 255) * shade);
      pixels[index + 1] = Math.round(((rgb >> 8) & 255) * shade);
      pixels[index + 2] = Math.round((rgb & 255) * shade);
      pixels[index + 3] = Math.round(
        depthCenter + (cameraDistance - hit.depth * cellSize) * depthSteps
      );
    }
  }
  return { size, pixels };
}
