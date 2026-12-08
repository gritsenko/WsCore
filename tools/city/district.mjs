// Generates Voxel City's district: WsServer/WsServer/Games/City/District.json — the map the
// server drives on and the page draws (roads, buildings, every box a car stops at, the
// garage zone, the spawn bays). Deterministic: run `node tools/city/district.mjs` after an
// edit here and commit both files.
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const roadCenters = [-84, -28, 28, 84];
const roadWidth = 20;
const half = roadWidth / 2;
/** The sidewalk's width beyond the road's edge. */
const sidewalk = 3.5;
const walk = half + sidewalk;
const limit = 104;
/** Lamps and planters stand on the sidewalk this far from the road's axis. */
const kerbLine = half + 1.3;

// The garage: block (0, 2), its doors on the street z = 84 between the nodes x = −84 and −28,
// which has no traffic. The zone is where a car stops to use it: the road's near lane and a
// metre of the sidewalk. The spawn bays are on the far lane.
const garageStreet = roadCenters[3];
const garage = { minX: -66, maxX: -46, minZ: garageStreet - half - 1, maxZ: garageStreet - 3 };
const bays = { x: -72, z: garageStreet + 2, step: 4.5, perRow: 8 };
// The stadium: block (2, 2), its gate on the same street z = 84 (between the nodes x = 28 and
// 84). The zone is where a car stops to enter it — the near (westbound) lane in front of the
// gate; a car back from a race comes out there, heading west with the traffic.
const stadium = { minX: 46, maxX: 66, minZ: garageStreet - half - 1, maxZ: garageStreet - 3 };
const stadiumExit = { x: 56, z: garageStreet - half / 2, heading: -Math.PI / 2 };

const blockCentre = i => (roadCenters[i] + roadCenters[i + 1]) / 2;
const r1 = value => Math.round(value * 10) / 10;

const buildings = [];
const props = [];
const building = (x, z, width, depth, height, kind) =>
  buildings.push({ x, z, width, depth, height, kind });
const prop = (kind, x, z, width, depth) =>
  props.push({ kind, x: r1(x), z: r1(z), width, depth });

// ---- buildings, block by block (i along x, j along z; centres −56, 0, 56) -----------------
const B = (i, j) => [blockCentre(i), blockCentre(j)];
{
  let [x, z] = B(0, 0);
  building(x, z - 4, 26, 18, 10, 'works');
  prop('container', x - 8, z + 9, 6, 2.5);
  prop('container', x - 1, z + 9, 6, 2.5);
  prop('vent', x + 8, z + 9.5, 2, 2);

  [x, z] = B(1, 0);
  building(x - 7, z, 12, 26, 14, 'stack');
  building(x + 7, z, 12, 26, 13, 'stack');

  [x, z] = B(2, 0);
  building(x, z, 26, 26, 22, 'mega');

  [x, z] = B(0, 1);
  building(x, z, 24, 26, 20, 'mega');

  [x, z] = B(1, 1);
  building(x, z, 27, 27, 26, 'mega');

  [x, z] = B(2, 1);
  building(x, z - 6, 26, 14, 9, 'works');
  prop('container', x - 9, z + 7, 2.5, 6);
  prop('container', x - 5.5, z + 7, 2.5, 6);
  prop('vent', x + 3, z + 6, 2, 2);
  prop('vent', x + 7, z + 9, 2, 2);
  prop('barrier', x + 10, z + 5, 3, 1);

  [x, z] = B(0, 2);
  building(x, z + 7.5, 22, 12, 6, 'garage');
  prop('container', x - 9, z - 9, 6, 2.5);
  prop('container', x - 9, z - 5.5, 6, 2.5);
  prop('container', x + 2, z - 9, 6, 2.5);
  prop('vent', x + 10, z - 8, 2, 2);

  [x, z] = B(1, 2);
  building(x, z - 7, 26, 12, 12, 'stack');
  building(x, z + 8, 26, 10, 10, 'stack');

  [x, z] = B(2, 2);
  // Low, so it hides nothing of the street north of it.
  building(x, z - 1, 28, 26, 8, 'stadium');
}

// ---- the sidewalks: lamps and planters between the intersections ----------------------------
const nearZone = (zone, x, z) =>
  x > zone.minX - 3 && x < zone.maxX + 3 && z > zone.minZ - 3 && z < zone.maxZ + 3;
const nearGarage = (x, z) => nearZone(garage, x, z) || nearZone(stadium, x, z);
for (const axis of roadCenters) {
  for (let k = 0; k + 1 < roadCenters.length; k++) {
    const mid = blockCentre(k);
    for (const side of [-1, 1]) {
      const across = axis + side * kerbLine;
      for (const [offset, kind] of [
        [-9, 'lamp'],
        [0, 'tree'],
        [9, 'lamp'],
      ]) {
        const along = mid + offset;
        // Along a road with z = axis (running along x) and one with x = axis.
        if (!nearGarage(along, across)) prop(kind, along, across, kind === 'tree' ? 1 : 0.5, kind === 'tree' ? 1 : 0.5);
        if (!nearGarage(across, along)) prop(kind, across, along, kind === 'tree' ? 1 : 0.5, kind === 'tree' ? 1 : 0.5);
      }
    }
  }
}

const district = { limit, roadCenters, roadWidth, sidewalk, garage, bays, stadium, stadiumExit, buildings, props };
const out = fileURLToPath(
  new URL('../../WsServer/WsServer/Games/City/District.json', import.meta.url)
);
// One box per line: readable diffs without a page per building.
const json = JSON.stringify(district, null, 2).replace(
  /\{\n\s+([^{}\[\]]*?)\n\s+\}/g,
  (_, body) => `{ ${body.replace(/\n\s+/g, ' ')} }`
);
writeFileSync(out, json.replace(/\[\n\s+(-?[\d.]+(?:,\n\s+-?[\d.]+)*)\n\s+\]/g, (_, list) => `[${list.replace(/\n\s+/g, ' ')}]`) + '\n');
console.log(`${buildings.length} buildings, ${props.length} props → ${out}`);
