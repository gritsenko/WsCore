/**
 * The city HUD's pixel art, drawn at start into tiny canvases: rusty riveted frames (9-slice
 * `border-image`s; one source pixel = one HUD unit `--u`), sunken screen wells, buttons and
 * the yellow-black hazard stripe. Nothing is a vector: the HUD is made of square pixels, like
 * the city under it. The pictures (icons, passengers) are sprites: hud/sprites/*.png.
 */
import { pixelUrl, type Palette, type PixelRows } from '../../mechs/hud/PixelArt';

/** The big panels' frame: its size and how far in it is sliced (the border), in pixels. */
export const frameSize = 24;
export const frameSlice = 6;

export interface FramePaint {
  outline: string;
  /** The rim, lit top-left: light, mid, dark, and rust specks over it. */
  light: string;
  rim: string;
  dark: string;
  rust: string;
  /** The dark line inside the rim, and the fill. */
  line: string;
  fill: string;
  /** Rivet heads in the corners (empty: none). */
  rivet: string;
  rivetLight: string;
}

/** A small deterministic noise, so every page draws the same rust. */
const speck = (x: number, y: number, seed: number) =>
  ((Math.imul(x * 374761393 + y * 668265263 + seed * 2147483, 1274126177) >>> 0) % 997) / 997;

/**
 * A frame as rows of palette keys: an outline with cut corners, a three-pixel bevelled rim
 * with rust specks, a dark inner line and rivets in the corners. Keys: o outline, l light,
 * m rim, d dark, r rust, n line, f fill, v rivet, w rivet light, '.' clear.
 */
export function frameRows(size = frameSize, slice = frameSlice, seed = 1, rivets = true): string[] {
  const rows: string[] = [];
  const last = size - 1;
  for (let y = 0; y < size; y++) {
    let row = '';
    for (let x = 0; x < size; x++) {
      const edge = Math.min(x, y, last - x, last - y);
      const corner = (x === 0 || x === last) && (y === 0 || y === last);
      let key: string;
      if (corner) key = '.';
      else if (edge === 0) key = 'o';
      else if (edge < slice - 2) {
        // The rim: light on the top and left, dark on the bottom and right.
        const lit = y === 1 || x === 1;
        const shade = y === last - 1 || x === last - 1;
        key = lit && !shade ? 'l' : shade ? 'd' : speck(x, y, seed) > 0.78 ? 'r' : 'm';
      } else if (edge === slice - 2) key = 'n';
      else key = 'f';
      row += key;
    }
    rows.push(row);
  }
  if (rivets) {
    // A 2 × 2 rivet in the rim of each corner, its top-left pixel catching the light.
    const at = 2;
    for (const [cx, cy] of [
      [at, at],
      [last - at - 1, at],
      [at, last - at - 1],
      [last - at - 1, last - at - 1],
    ]) {
      for (let dy = 0; dy < 2; dy++) {
        const chars = rows[cy + dy].split('');
        for (let dx = 0; dx < 2; dx++) chars[cx + dx] = dx === 0 && dy === 0 ? 'w' : 'v';
        rows[cy + dy] = chars.join('');
      }
    }
  }
  return rows;
}

export function frameUrl(rows: PixelRows, paint: FramePaint): string | null {
  return pixelUrl(rows, {
    o: paint.outline,
    l: paint.light,
    m: paint.rim,
    d: paint.dark,
    r: paint.rust,
    n: paint.line,
    f: paint.fill,
    v: paint.rivet,
    w: paint.rivetLight,
  });
}

const outline = '#120c08';

/** The frames by name: `--frame-{name}` on the root. */
export const framePaints: Record<
  string,
  { paint: FramePaint; rivets: boolean; seed: number; slice: number }
> = {
  /** The big rusty panels. */
  panel: {
    seed: 1,
    slice: 6,
    rivets: true,
    paint: {
      outline,
      light: '#a8703f',
      rim: '#6e4528',
      dark: '#38210f',
      rust: '#8a4a22',
      line: '#1b120c',
      fill: 'rgb(34 27 22 / 94%)',
      rivet: '#8d6a45',
      rivetLight: '#e0b070',
    },
  },
  /** Screens sunk into the panels (money, the clock, the minimap, portraits). */
  well: {
    seed: 2,
    slice: 4,
    rivets: false,
    paint: {
      outline,
      light: '#2a1e15',
      rim: '#4a3220',
      dark: '#8a6040',
      rust: '#5a3a22',
      line: '#0b0806',
      fill: 'rgb(20 16 13 / 96%)',
      rivet: '',
      rivetLight: '',
    },
  },
  /** Amber: what matters now (money, the label plates). */
  accent: {
    seed: 3,
    slice: 5,
    rivets: true,
    paint: {
      outline,
      light: '#ffd27a',
      rim: '#d38a2c',
      dark: '#7a4a12',
      rust: '#b86e22',
      line: '#2a1a08',
      fill: 'rgb(44 32 20 / 96%)',
      rivet: '#9a6420',
      rivetLight: '#fff0c0',
    },
  },
  button: {
    seed: 4,
    slice: 4,
    rivets: false,
    paint: {
      outline,
      light: '#b88a5a',
      rim: '#7a5636',
      dark: '#3e2a18',
      rust: '#8e5a30',
      line: '#1b120c',
      fill: 'rgb(58 44 32 / 97%)',
      rivet: '',
      rivetLight: '',
    },
  },
  good: {
    seed: 5,
    slice: 4,
    rivets: false,
    paint: {
      outline,
      light: '#b6f28a',
      rim: '#5fae3e',
      dark: '#2a5a1a',
      rust: '#4a8a30',
      line: '#14280c',
      fill: 'rgb(36 56 28 / 97%)',
      rivet: '',
      rivetLight: '',
    },
  },
  danger: {
    seed: 6,
    slice: 4,
    rivets: false,
    paint: {
      outline,
      light: '#ff9a7a',
      rim: '#c2452e',
      dark: '#5e1a10',
      rust: '#9a3420',
      line: '#2a0c08',
      fill: 'rgb(62 28 22 / 97%)',
      rivet: '',
      rivetLight: '',
    },
  },
};

/** The hazard stripe: an 8 × 8 tile of diagonal yellow and black steps. */
export const hazardRows: PixelRows = [
  'yyyykkkk',
  'yyykkkky',
  'yykkkkyy',
  'ykkkkyyy',
  'kkkkyyyy',
  'kkkyyyyk',
  'kkyyyykk',
  'kyyyykkk',
];

/** Draws pixel rows into a canvas, one canvas pixel each (the canvas is sized to them). */
export function drawPixels(canvas: HTMLCanvasElement, rows: PixelRows, palette: Palette): void {
  const height = rows.length;
  const width = Math.max(...rows.map(row => row.length));
  if (canvas.width !== width) canvas.width = width;
  if (canvas.height !== height) canvas.height = height;
  const g = canvas.getContext('2d');
  if (!g) return;
  g.clearRect(0, 0, width, height);
  rows.forEach((row, y) => {
    for (let x = 0; x < row.length; x++) {
      const color = palette[row[x]];
      if (!color) continue;
      g.fillStyle = color;
      g.fillRect(x, y, 1, 1);
    }
  });
}

/** The credit coin that stands for money in HUD text (`Format.credit`): 7 × 7, a stamped C. */
export const creditRows: PixelRows = [
  '.kkkkk.',
  'kaaaaak',
  'kabbbhk',
  'kabaaak',
  'kabbbak',
  'khaaaak',
  '.kkkkk.',
];

/** Puts every frame, the hazard tile and the credit coin on the root (`--frame-{name}`, `--hazard`, `--credit`). */
export function installArt(root: HTMLElement): void {
  for (const [name, { paint, rivets, seed, slice }] of Object.entries(framePaints)) {
    const url = frameUrl(frameRows(slice * 4, slice, seed, rivets), paint);
    if (url) root.style.setProperty(`--frame-${name}`, `url(${url})`);
  }
  const hazard = pixelUrl(hazardRows, { y: '#f0b43c', k: '#1a140f' });
  if (hazard) root.style.setProperty('--hazard', `url(${hazard})`);
  const coin = pixelUrl(creditRows, { k: '#3a2008', a: '#f0b43c', b: '#8a5410', h: '#ffe6a0' });
  if (coin) root.style.setProperty('--credit', `url(${coin})`);
}

/**
 * The HUD unit in device pixels: a whole number, so every HUD pixel — frames and the pixel
 * font (Tiny5 at 8 units: one font pixel = one unit) — is crisp. At least 1.25 device
 * pixels' worth per CSS pixel (text stays readable on dense phones), and one more for every
 * 700 device pixels of the screen's short side.
 */
export function cityUnit(devicePixelRatio: number, shortSideCss: number): number {
  const dpr = devicePixelRatio > 0 ? devicePixelRatio : 1;
  return Math.max(1, Math.round(dpr * 1.25), Math.ceil((shortSideCss * dpr) / 700));
}
