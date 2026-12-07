/**
 * The HUD's pixel art, drawn at start into tiny canvases: the riveted metal frames every panel
 * wears (as 9-slice `border-image`s, one source pixel = one HUD unit `--u`) and the icons.
 * Nothing is a vector: the HUD is made of the same square pixels as the arena.
 */

/** A picture as rows of characters; each character is a key of the palette ('.' = clear). */
export type PixelRows = readonly string[];
export type Palette = Readonly<Record<string, string>>;

/** The picture as a PNG data URL (`null` where there is no canvas — tests). */
export function pixelUrl(rows: PixelRows, palette: Palette): string | null {
  const height = rows.length;
  const width = Math.max(...rows.map(r => r.length));
  const canvas = typeof document === 'undefined' ? null : document.createElement('canvas');
  const g = canvas?.getContext('2d');
  if (!canvas || !g) return null;
  canvas.width = width;
  canvas.height = height;
  rows.forEach((row, y) => {
    for (let x = 0; x < row.length; x++) {
      const color = palette[row[x]];
      if (!color) continue;
      g.fillStyle = color;
      g.fillRect(x, y, 1, 1);
    }
  });
  return canvas.toDataURL();
}

/**
 * A 12 × 12 frame, sliced 4 pixels in: a black outline with cut corners, a bevelled metal rim
 * (lit from the top left), a dark inner line, rivets in the corners and the fill.
 * o outline · h highlight · m rim · s shadow · d inner line · r rivet · f fill
 */
export const frameRows: PixelRows = [
  '.oooooooooo.',
  'ohhhhhhhhhho',
  'ohmmmmmmmmso',
  'ohmrddddrmso',
  'ohmdffffdmso',
  'ohmdffffdmso',
  'ohmdffffdmso',
  'ohmdffffdmso',
  'ohmrddddrmso',
  'ohmmmmmmmmso',
  'osssssssssso',
  '.oooooooooo.',
];

/** A sunken well (bars, the minimap, portraits): shadow on top, light below. */
export const insetRows: PixelRows = [
  '.oooooooooo.',
  'osssssssssso',
  'osddddddddho',
  'osdffffffdho',
  'osdffffffdho',
  'osdffffffdho',
  'osdffffffdho',
  'osdffffffdho',
  'osdffffffdho',
  'osddddddddho',
  'ohhhhhhhhhho',
  '.oooooooooo.',
];

export interface FrameColors {
  outline: string;
  highlight: string;
  rim: string;
  shadow: string;
  line: string;
  rivet: string;
  fill: string;
}

export function frameUrl(rows: PixelRows, c: FrameColors): string | null {
  return pixelUrl(rows, {
    o: c.outline,
    h: c.highlight,
    m: c.rim,
    s: c.shadow,
    d: c.line,
    r: c.rivet,
    f: c.fill,
  });
}

const outline = '#16120d';

/** The frames by name: `--frame-{name}` on the root. */
export const frames: Record<string, { rows: PixelRows; colors: FrameColors }> = {
  panel: {
    rows: frameRows,
    colors: {
      outline,
      highlight: '#8d8a6c',
      rim: '#5c5a48',
      shadow: '#2e2d24',
      line: '#1f1e18',
      rivet: '#b5b08a',
      fill: 'rgb(46 46 37 / 92%)',
    },
  },
  inset: {
    rows: insetRows,
    colors: {
      outline,
      highlight: '#6d6a54',
      rim: '#000',
      shadow: '#1b1a14',
      line: '#24231c',
      rivet: '#000',
      fill: 'rgb(24 23 18 / 94%)',
    },
  },
  button: {
    rows: frameRows,
    colors: {
      outline,
      highlight: '#a9a582',
      rim: '#716e57',
      shadow: '#3a3929',
      line: '#24231c',
      rivet: '#d2cca1',
      fill: 'rgb(62 61 48 / 96%)',
    },
  },
  ready: {
    rows: frameRows,
    colors: {
      outline,
      highlight: '#9ff5a3',
      rim: '#4fc35d',
      shadow: '#23652c',
      line: '#173d1c',
      rivet: '#d9ffd6',
      fill: 'rgb(38 52 34 / 94%)',
    },
  },
  accent: {
    rows: frameRows,
    colors: {
      outline,
      highlight: '#ffe08a',
      rim: '#d69a2a',
      shadow: '#7a4f12',
      line: '#3d2a0b',
      rivet: '#fff1c2',
      fill: 'rgb(56 48 32 / 94%)',
    },
  },
  danger: {
    rows: frameRows,
    colors: {
      outline,
      highlight: '#ff9b84',
      rim: '#d9473a',
      shadow: '#6e1d16',
      line: '#3d100c',
      rivet: '#ffd2c6',
      fill: 'rgb(60 30 24 / 94%)',
    },
  },
};

/** Puts every frame on the root as `--frame-{name}: url(…)`. */
export function installFrames(root: HTMLElement): void {
  for (const [name, frame] of Object.entries(frames)) {
    const url = frameUrl(frame.rows, frame.colors);
    if (url) root.style.setProperty(`--frame-${name}`, `url(${url})`);
  }
}

const ink = '#f4ecd2';
const dark = '#16120d';

/** 11 × 11 icons: k = ink, d = its dark edge, a / b = accents. */
export const icons: Record<string, { rows: PixelRows; palette: Palette }> = {
  dash: {
    rows: [
      '...........',
      '.kk...kk...',
      '..kk...kk..',
      '...kk...kk.',
      '....kk...kk',
      '...kk...kk.',
      '..kk...kk..',
      '.kk...kk...',
      '...........',
    ],
    palette: { k: '#8ff0ff' },
  },
  shield: {
    rows: [
      '...........',
      '....kkk....',
      '..kk...kk..',
      '.k..aaa..k.',
      '.k.a...a.k.',
      'k.a.....a.k',
      'k.a.....a.k',
      'kkkkkkkkkkk',
      '...........',
    ],
    palette: { k: '#8ff0ff', a: '#3fb7d6' },
  },
  repair: {
    rows: [
      '...........',
      '....kkk....',
      '....kak....',
      '....kak....',
      '.kkkkakkkk.',
      '.kaaaaaaak.',
      '.kkkkakkkk.',
      '....kak....',
      '....kak....',
      '....kkk....',
      '...........',
    ],
    palette: { k: '#2e7d3a', a: '#9dffb0' },
  },
  mg: {
    rows: [
      '...........',
      '...........',
      'kkkkkkkk...',
      'aaaaaaaakkk',
      'kkkkkkkk..k',
      '.......kkkk',
      'kkkkkkkk..k',
      'aaaaaaaakkk',
      'kkkkkkkk...',
      '...........',
    ],
    palette: { k: dark, a: '#4a4f57' },
  },
  plasma: {
    rows: [
      '......kk...',
      '.....kak...',
      '....kak....',
      '...kaak....',
      '..kaaakkk..',
      '..kkkaaak..',
      '....kaak...',
      '....kak....',
      '...kak.....',
      '...kk......',
    ],
    palette: { k: dark, a: '#3fb7d6' },
  },
  rockets: {
    rows: [
      '.......kk..',
      '......kaak.',
      '.....kaaak.',
      '....kaaak..',
      '...kaaak...',
      '..kaaak....',
      '.kkkak.....',
      '.kbk.k.....',
      'kbk........',
      'kk.........',
    ],
    palette: { k: dark, a: '#8f5232', b: '#f0b43c' },
  },
  skull: {
    rows: ['.kkkkk.', 'kkkkkkk', 'k..k..k', 'kkkkkkk', '.kk.kk.', '.k.k.k.'],
    palette: { k: ink },
  },
  crown: {
    rows: ['k..k..k', 'kk.k.kk', 'kkkkkkk', 'kakakak', 'kkkkkkk'],
    palette: { k: '#f0b43c', a: '#fff1c2' },
  },
};

/** Every icon as a data URL by name (empty where there is no canvas). */
export function iconUrls(): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [name, icon] of Object.entries(icons))
    out[name] = pixelUrl(icon.rows, icon.palette) ?? '';
  return out;
}

/**
 * The HUD unit in device pixels: half a pixel of the arena (so a HUD pixel sits on the arena's
 * grid), never under two device pixels per CSS pixel's worth of density — text stays readable
 * on a dense phone screen.
 */
export function hudUnit(arenaScale: number, devicePixelRatio: number): number {
  return Math.max(2 * Math.max(1, Math.round(devicePixelRatio)), Math.floor(arenaScale / 2));
}
