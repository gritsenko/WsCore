import * as THREE from 'three';
import district from '../../../WsServer/WsServer/Games/City/District.json';

type Block = [
  x: number,
  y: number,
  z: number,
  width: number,
  height: number,
  depth: number,
  color: number,
];
const cube = new THREE.BoxGeometry(1, 1, 1);

function blocks(items: Block[], material: THREE.Material): THREE.InstancedMesh {
  const mesh = new THREE.InstancedMesh(cube, material, items.length);
  const shape = new THREE.Object3D();
  const tint = new THREE.Color();
  for (const [index, [x, y, z, width, height, depth, color]] of items.entries()) {
    shape.position.set(x, y, z);
    shape.scale.set(width, height, depth);
    shape.updateMatrix();
    mesh.setMatrixAt(index, shape.matrix);
    mesh.setColorAt(index, tint.setHex(color));
  }
  return mesh;
}

export function label(text: string, foreground: string, background: string): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 64;
  const context = canvas.getContext('2d')!;
  context.fillStyle = background;
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.fillStyle = foreground;
  context.font = 'bold 32px monospace';
  context.textAlign = 'center';
  context.textBaseline = 'middle';
  context.fillText(text, 128, 33, 236);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

export function buildDistrict(scene: THREE.Scene): void {
  const { limit, roadCenters, roadWidth, buildings } = district;
  const size = limit * 2;
  const solid: Block[] = [
    [0, -0.5, 0, size, 1, size, 0x343a36],
    [0, -0.2, limit, size, 0.6, 0.7, 0xa19170],
    [0, -0.2, -limit, size, 0.6, 0.7, 0xa19170],
    [limit, -0.2, 0, 0.7, 0.6, size, 0xa19170],
    [-limit, -0.2, 0, 0.7, 0.6, size, 0xa19170],
  ];
  const lit: Block[] = [];
  for (const road of roadCenters) {
    solid.push(
      [road, 0, 0, roadWidth, 0.05, size, 0x232b30],
      [0, 0, road, size, 0.05, roadWidth, 0x232b30]
    );
    for (let distance = -60; distance < 63; distance += 4) {
      if (roadCenters.some(center => Math.abs(center - distance) < 8)) continue;
      solid.push(
        [road, 0.05, distance, 0.17, 0.06, 1.65, 0x9e8453],
        [distance, 0.05, road, 1.65, 0.06, 0.17, 0x9e8453]
      );
    }
    for (const distance of [-56, -40, -8, 8, 40, 56]) {
      solid.push(
        [road + 6.4, 1.85, distance, 0.23, 3.7, 0.23, 0x47535a],
        [road + 5.85, 3.6, distance, 1.15, 0.2, 0.3, 0x47535a]
      );
      lit.push([road + 5.4, 3.48, distance, 0.52, 0.12, 0.4, 0xf1ad54]);
    }
  }

  for (const [index, building] of buildings.entries()) {
    const { x, z, width, depth, height, kind } = building;
    const wall = kind === 'tower' ? 0x536874 : kind === 'garage' ? 0xa66d3d : 0x785247;
    solid.push(
      [x + 0.65, 0.04, z + 1.2, width + 1.6, 0.08, depth + 2.8, 0x222522],
      [x, height / 2, z, width, height, depth, wall],
      [x, height, z, width + 0.35, 0.5, depth + 0.35, 0x9b8981],
      [x, height + 0.23, z, width - 1.1, 0.18, depth - 1.1, 0x39464a]
    );

    for (let heightAt = 3; heightAt < height - 1; heightAt += 3) {
      for (let offset = -width / 2 + 2; offset < width / 2 - 1; offset += 3) {
        const color = (Math.round(offset) + heightAt + index) % 4 === 0 ? 0x3f5159 : 0xc98b4a;
        lit.push(
          [x + offset, heightAt, z + depth / 2, 1.35, 0.9, 0.08, color],
          [x + offset, heightAt, z - depth / 2, 1.35, 0.9, 0.08, color]
        );
      }
      for (let offset = -depth / 2 + 2; offset < depth / 2 - 1; offset += 3) {
        lit.push(
          [x + width / 2, heightAt, z + offset, 0.08, 0.9, 1.35, 0x789592],
          [x - width / 2, heightAt, z + offset, 0.08, 0.9, 1.35, 0x789592]
        );
      }
    }

    for (const offset of [-0.29, -0.14, 0.21]) {
      if (kind === 'garage') break;
      solid.push([x + width * offset, height + 0.7, z - depth * 0.22, 2, 1.15, 2.8, 0x667477]);
      solid.push([x + width * offset, height + 1.3, z - depth * 0.22, 1.1, 0.12, 2, 0x333e40]);
    }

    if (kind === 'garage') {
      for (const offset of [-5, 0, 5]) {
        solid.push([x + offset, 1.6, z + depth / 2, 3.6, 3.2, 0.18, 0x4c554d]);
        lit.push([x + offset, 3.4, z + depth / 2 + 0.13, 2, 0.16, 0.22, 0xffc364]);
      }
      const sign = new THREE.Mesh(
        new THREE.PlaneGeometry(12, 3),
        new THREE.MeshBasicMaterial({ map: label('ТАКСОПАРК', '#1d221c', '#edb450') })
      );
      sign.rotation.x = -Math.PI / 2;
      sign.position.set(x, height + 0.34, z);
      scene.add(sign);
    }
  }
  for (let mark = 0; mark < 8; mark++) {
    const offset = -2.4 + mark * 0.68;
    lit.push([45 + offset, 0.07, 50.5, 0.65, 0.06, 0.75, mark % 2 ? 0x263230 : 0xd9c699]);
    lit.push([45 + offset, 0.07, 51.27, 0.65, 0.06, 0.75, mark % 2 ? 0xd9c699 : 0x263230]);
  }

  scene.add(
    blocks(solid, new THREE.MeshLambertMaterial()),
    blocks(lit, new THREE.MeshBasicMaterial())
  );
}

export function carModel(color: number): THREE.Group {
  const car = new THREE.Group();
  car.add(
    blocks(
      [
        [0, 0.035, 0, 1.95, 0.04, 3.3, 0x171f20],
        [0, 0.43, 0, 1.65, 0.6, 2.9, color],
        [0, 0.9, 0.1, 1.3, 0.47, 1.41, 0x354752],
        [0, 1.17, 0.16, 1.15, 0.13, 1.05, color],
        [0, 1.31, 0.08, 0.45, 0.17, 0.34, 0xe7d3a6],
        ...[-0.82, 0.82].flatMap(x =>
          [-0.88, 0.91].map((z): Block => [x, 0.25, z, 0.35, 0.48, 0.57, 0x161b1f])
        ),
      ],
      carBody
    ),
    blocks(
      [-0.56, 0.56].flatMap((x): Block[] => [
        [x, 0.5, -1.45, 0.36, 0.17, 0.09, 0xffe6ad],
        [x, 0.48, 1.45, 0.29, 0.15, 0.09, 0xe14f3d],
      ]),
      carLights
    )
  );
  return car;
}

const carBody = new THREE.MeshLambertMaterial();
const carLights = new THREE.MeshBasicMaterial();
