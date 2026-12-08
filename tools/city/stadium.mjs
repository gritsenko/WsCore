// Generates the stadium's race track: WsServer/WsServer/Games/City/Stadium.json — the map the
// server races on and the page draws (the centre line, the width, the start, the grid, the
// checkpoints, the bonus spots, the stands round it). Deterministic: run
// `node tools/city/stadium.mjs` after an edit here and commit both files.
//
// The track is a closed Catmull-Rom spline through the control points below, sampled every
// ~2 units of arc length; the server and the page measure everything (walls, progress)
// against those samples, so they always agree.
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

/** Half the track's width (the walls stand there). */
const halfWidth = 9;
/** Control points, in racing order (clockwise on the screen: x east, z south). */
const control = [
  [-70, -58],
  [-10, -62],
  [50, -58],
  [96, -44],
  [116, -10],
  [108, 26],
  [78, 44],
  [44, 34],
  [14, 18],
  [-14, 30],
  [-40, 52],
  [-80, 56],
  [-110, 36],
  [-120, 0],
  [-108, -40],
];
const sampleStep = 2;
/** The start line: this far along the first straight (arc length from the first sample). */
const startAt = 40;
const checkpointCount = 8;
const r2 = value => Math.round(value * 100) / 100;

function catmull(p0, p1, p2, p3, t) {
  const t2 = t * t;
  const t3 = t2 * t;
  return [0, 1].map(
    k =>
      0.5 *
      (2 * p1[k] +
        (-p0[k] + p2[k]) * t +
        (2 * p0[k] - 5 * p1[k] + 4 * p2[k] - p3[k]) * t2 +
        (-p0[k] + 3 * p1[k] - 3 * p2[k] + p3[k]) * t3)
  );
}

// A dense polyline first, then resampled evenly by arc length.
const dense = [];
const n = control.length;
for (let i = 0; i < n; i++) {
  const [p0, p1, p2, p3] = [-1, 0, 1, 2].map(k => control[(i + k + n) % n]);
  for (let j = 0; j < 200; j++) dense.push(catmull(p0, p1, p2, p3, j / 200));
}
const denseLength = [0];
for (let i = 1; i <= dense.length; i++) {
  const [ax, az] = dense[i - 1];
  const [bx, bz] = dense[i % dense.length];
  denseLength.push(denseLength[i - 1] + Math.hypot(bx - ax, bz - az));
}
const total = denseLength[dense.length];
const count = Math.round(total / sampleStep);
const pointAt = s => {
  s = ((s % total) + total) % total;
  let lo = 0;
  let hi = dense.length;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (denseLength[mid] <= s) lo = mid;
    else hi = mid;
  }
  const t = (s - denseLength[lo]) / (denseLength[lo + 1] - denseLength[lo]);
  const [ax, az] = dense[lo];
  const [bx, bz] = dense[(lo + 1) % dense.length];
  return [ax + (bx - ax) * t, az + (bz - az) * t];
};
// The samples start at the start line: s = 0 is the line.
const centre = [];
for (let i = 0; i < count; i++) centre.push(pointAt(startAt + (i * total) / count).map(r2));

// ---- checks: no part of the track comes near another, no turn too tight ---------------------
let length = 0;
for (let i = 0; i < count; i++) {
  const [ax, az] = centre[i];
  const [bx, bz] = centre[(i + 1) % count];
  length += Math.hypot(bx - ax, bz - az);
}
const heading = i => {
  const [ax, az] = centre[(i - 1 + count) % count];
  const [bx, bz] = centre[(i + 1) % count];
  return Math.atan2(bx - ax, -(bz - az));
};
let minRadius = Infinity;
for (let i = 0; i < count; i++) {
  const a = heading(i);
  const b = heading(i + 1);
  const turn = Math.abs(Math.atan2(Math.sin(b - a), Math.cos(b - a)));
  if (turn > 1e-6) minRadius = Math.min(minRadius, length / count / turn);
}
let minGap = Infinity;
for (let i = 0; i < count; i++)
  for (let j = 0; j < count; j++) {
    const along = Math.min(Math.abs(i - j), count - Math.abs(i - j)) * (length / count);
    if (along < 60) continue;
    minGap = Math.min(minGap, Math.hypot(centre[i][0] - centre[j][0], centre[i][1] - centre[j][1]));
  }
if (minRadius < halfWidth + 3) throw new Error(`a turn is too tight: radius ${minRadius.toFixed(1)}`);
// Two stretches of track: two half widths, the walls and a margin between them.
if (minGap < 2 * halfWidth + 8) throw new Error(`two parts of the track come too close: ${minGap.toFixed(1)}`);

// ---- the start grid: two columns behind the line, facing along the track ------------------
const along = s => {
  const [x, z] = pointAt(startAt + s);
  const [x2, z2] = pointAt(startAt + s + 1);
  const h = Math.atan2(x2 - x, -(z2 - z));
  return { x, z, heading: h, rightX: Math.cos(h), rightZ: Math.sin(h) };
};
const grid = [];
for (let slot = 0; slot < 8; slot++) {
  const row = Math.floor(slot / 2);
  const side = slot % 2 === 0 ? -1 : 1;
  const at = along(-6 - row * 7 - (side > 0 ? 3 : 0));
  grid.push({
    x: r2(at.x + at.rightX * side * 4),
    z: r2(at.z + at.rightZ * side * 4),
    heading: Math.round(at.heading * 1000) / 1000,
  });
}

// ---- checkpoints: evenly round the lap, the first is the line -------------------------------
const checkpoints = [];
for (let k = 0; k < checkpointCount; k++) checkpoints.push(r2((k * length) / checkpointCount));

// ---- bonuses: rows across the track at a few places, the kinds taking turns -----------------
// kinds: 0 ammo, 1 repair, 2 nitro, 3 shield
const bonusAt = [0.12, 0.3, 0.46, 0.62, 0.78, 0.92];
const bonuses = [];
bonusAt.forEach((share, row) => {
  const at = along(share * length);
  [-4.5, 0, 4.5].forEach((offset, column) => {
    bonuses.push({
      x: r2(at.x + at.rightX * offset),
      z: r2(at.z + at.rightZ * offset),
      kind: (row + column) % 4,
    });
  });
});

// ---- the stands and the floodlights round the track (drawn only; nothing drives there) -----
let minX = Infinity;
let maxX = -Infinity;
let minZ = Infinity;
let maxZ = -Infinity;
for (const [x, z] of centre) {
  minX = Math.min(minX, x);
  maxX = Math.max(maxX, x);
  minZ = Math.min(minZ, z);
  maxZ = Math.max(maxZ, z);
}
const margin = halfWidth + 10;
const bounds = {
  minX: Math.floor(minX - margin),
  maxX: Math.ceil(maxX + margin),
  minZ: Math.floor(minZ - margin),
  maxZ: Math.ceil(maxZ + margin),
};
// The stands: long and low along the north side (behind the far straight, seen from the
// camera without hiding it), short blocks at the ends.
const stands = [
  { x: 0, z: bounds.minZ - 6, width: 180, depth: 10, height: 7 },
  { x: bounds.minX - 6, z: 0, width: 10, depth: 70, height: 5 },
  { x: bounds.maxX + 6, z: 0, width: 10, depth: 60, height: 5 },
];
const lights = [
  { x: bounds.minX - 4, z: bounds.minZ - 4 },
  { x: bounds.maxX + 4, z: bounds.minZ - 4 },
  { x: bounds.minX - 4, z: bounds.maxZ + 4 },
  { x: bounds.maxX + 4, z: bounds.maxZ + 4 },
];

const track = {
  halfWidth,
  length: r2(length),
  centre,
  grid,
  checkpoints,
  bonuses,
  bounds,
  stands,
  lights,
};
const out = fileURLToPath(new URL('../../WsServer/WsServer/Games/City/Stadium.json', import.meta.url));
const json = JSON.stringify(track, null, 2)
  .replace(/\[\n\s+(-?[\d.]+),\n\s+(-?[\d.]+)\n\s+\]/g, '[$1, $2]')
  .replace(/\{\n\s+([^{}\[\]]*?)\n\s+\}/g, (_, body) => `{ ${body.replace(/\n\s+/g, ' ')} }`)
  .replace(/\[\n\s+(-?[\d.]+(?:,\n\s+-?[\d.]+)*)\n\s+\]/g, (_, list) => `[${list.replace(/\n\s+/g, ' ')}]`);
writeFileSync(out, json + '\n');
console.log(
  `lap ${length.toFixed(1)}, ${count} samples, tightest turn r ${minRadius.toFixed(1)}, ` +
    `closest other part ${minGap.toFixed(1)}, ${bonuses.length} bonuses → ${out}`
);
