import { meshModel, type MeshData, type Palette } from '../../voxel/Mesher';
import { VoxelModel } from '../../voxel/VoxelModel';
import { voxelSize } from './CityWorld';
import { material } from './Materials';

/** What floats over a marker. */
export enum MarkerIcon {
  Passenger,
  Parcel,
  Destination,
}

enum C {
  Light = 1,
  Dark,
  Accent,
  Count,
}

/** The markers' colours: also their light pillars' and their map dots'. */
export const markerColors: Record<MarkerIcon, number> = {
  [MarkerIcon.Passenger]: 0xffd45a,
  [MarkerIcon.Parcel]: 0x6fc3ea,
  [MarkerIcon.Destination]: 0x7dff8a,
};

const pictures: Record<MarkerIcon, { rows: string[]; depth: number }> = {
  // A bust: head and shoulders.
  [MarkerIcon.Passenger]: {
    rows: ['..###..', '..###..', '..###..', '.......', '.#####.', '#######', '#######'],
    depth: 2,
  },
  // A box tied with tape, standing on the pavement.
  [MarkerIcon.Parcel]: {
    rows: ['##a##', 'aaaaa', '##a##', '##a##'],
    depth: 5,
  },
  // An arrow pointing down at the spot.
  [MarkerIcon.Destination]: {
    rows: ['..###..', '..###..', '..###..', '#######', '.#####.', '..###..', '...#...'],
    depth: 2,
  },
};

/** An icon as voxels: a picture (top row first) pushed `depth` voxels deep. */
export function markerModel(icon: MarkerIcon): VoxelModel {
  const { rows, depth } = pictures[icon];
  const model = new VoxelModel(rows[0].length, rows.length, depth);
  for (const [row, line] of rows.entries()) {
    for (const [x, cell] of [...line].entries()) {
      if (cell === '.') continue;
      for (let z = 0; z < depth; z++) {
        const face = z === 0 || z === depth - 1;
        model.set(x, rows.length - 1 - row, z, cell === 'a' ? C.Accent : face ? C.Light : C.Dark);
      }
    }
  }
  if (icon === MarkerIcon.Parcel) {
    // The tape goes over the top as well.
    for (let z = 0; z < depth; z++) model.set(rows[0].length >> 1, rows.length - 1, z, C.Accent);
    for (let x = 0; x < rows[0].length; x++) model.set(x, rows.length - 1, depth >> 1, C.Accent);
  }
  return model;
}

function palette(icon: MarkerIcon): Palette {
  const colors: Palette[number][] = new Array(C.Count);
  const color = markerColors[icon];
  const shade = (k: number) =>
    (Math.round(((color >> 16) & 255) * k) << 16) |
    (Math.round(((color >> 8) & 255) * k) << 8) |
    Math.round((color & 255) * k);
  // Self-lit, so a marker reads the same in a building's shadow.
  colors[C.Light] = material(icon === MarkerIcon.Parcel ? 0xc79a5e : color, 0, 0.85);
  colors[C.Dark] = material(icon === MarkerIcon.Parcel ? 0xa67c45 : shade(0.7), 0, 0.85);
  colors[C.Accent] = material(icon === MarkerIcon.Parcel ? color : 0xffffff, 0, 0.9);
  return colors;
}

const cache = new Map<MarkerIcon, MeshData>();

/** An icon meshed, centred on the middle of its bottom. */
export function markerMesh(icon: MarkerIcon): MeshData {
  const cached = cache.get(icon);
  if (cached) return cached;
  const model = markerModel(icon);
  const mesh = meshModel(model, { palette: palette(icon), voxelSize });
  const cx = (model.sx * voxelSize) / 2;
  const cz = (model.sz * voxelSize) / 2;
  for (let i = 0; i < mesh.positions.length; i += 3) {
    mesh.positions[i] -= cx;
    mesh.positions[i + 2] -= cz;
  }
  cache.set(icon, mesh);
  return mesh;
}

/**
 * A flat ring of voxels on the ground around a spot: solid for an order, dashed for the
 * destination. One voxel high, self-lit, no dithering — it must read at a glance.
 */
export function ringModel(icon: MarkerIcon): VoxelModel {
  const destination = icon === MarkerIcon.Destination;
  const radius = destination ? 10 : 7;
  const size = radius * 2 + 1;
  const model = new VoxelModel(size, 1, size);
  for (let z = 0; z < size; z++) {
    for (let x = 0; x < size; x++) {
      const d = Math.hypot(x - radius, z - radius);
      if (d < radius - 1.2 || d > radius + 0.2) continue;
      if (
        destination &&
        Math.floor(((Math.atan2(z - radius, x - radius) + Math.PI) / Math.PI) * 8) % 2
      )
        continue;
      model.set(x, 0, z, C.Light);
    }
  }
  return model;
}

function ringPalette(icon: MarkerIcon): Palette {
  const colors: Palette[number][] = new Array(C.Count);
  colors[C.Light] = material(markerColors[icon], 0, 0.9);
  return colors;
}

const rings = new Map<MarkerIcon, MeshData>();

/** The ring meshed, centred on the spot, its bottom at y = 0. */
export function ringMesh(icon: MarkerIcon): MeshData {
  const cached = rings.get(icon);
  if (cached) return cached;
  const model = ringModel(icon);
  const mesh = meshModel(model, { palette: ringPalette(icon), voxelSize, skipBottom: true });
  const c = (model.sx * voxelSize) / 2;
  for (let i = 0; i < mesh.positions.length; i += 3) {
    mesh.positions[i] -= c;
    mesh.positions[i + 2] -= c;
  }
  rings.set(icon, mesh);
  return mesh;
}
