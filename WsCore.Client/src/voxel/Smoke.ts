import * as THREE from 'three';
import type { PixelView } from './PixelView';

interface Puff {
  mesh: THREE.Mesh;
  x: number;
  y: number;
  z: number;
  vx: number;
  vz: number;
  age: number;
  life: number;
}

const capacity = 56;

/**
 * Smoke from battered cars: little grey cubes that rise, drift and shrink — each on the
 * pixel grid, so it reads as pixel art rather than as a haze.
 */
export class Smoke {
  private readonly puffs: Puff[] = [];
  private readonly free: THREE.Mesh[] = [];
  private readonly materials = [0x8d8a86, 0x5c5a58, 0x3a3939].map(
    color => new THREE.MeshBasicMaterial({ color })
  );
  private seed = 1;

  constructor(private readonly scene: THREE.Scene) {
    const geometry = new THREE.BoxGeometry(0.25, 0.25, 0.25);
    for (let i = 0; i < capacity; i++) {
      const mesh = new THREE.Mesh(geometry, this.materials[0]);
      mesh.visible = false;
      mesh.renderOrder = 3;
      scene.add(mesh);
      this.free.push(mesh);
    }
  }

  private random(): number {
    this.seed = (this.seed * 16807) % 2147483647;
    return this.seed / 2147483647;
  }

  /**
   * Lets smoke out of a car's hood for one frame.
   * @param damage whole percent; nothing below 50, thicker and darker towards 100.
   */
  emit(x: number, y: number, z: number, heading: number, damage: number, seconds: number): void {
    if (damage < 50) return;
    const rate = 5 + ((damage - 50) / 50) * 13;
    if (this.random() > rate * seconds) return;
    const mesh = this.free.pop();
    if (!mesh) return;
    const dark = damage >= 100 ? 2 : damage >= 75 ? 1 : 0;
    mesh.material = this.materials[Math.min(2, dark + (this.random() < 0.3 ? 1 : 0))];
    mesh.visible = true;
    this.puffs.push({
      mesh,
      x: x + Math.sin(heading) * 1.3 + (this.random() - 0.5) * 0.5,
      y: y + 1.1,
      z: z - Math.cos(heading) * 1.3 + (this.random() - 0.5) * 0.5,
      vx: (this.random() - 0.5) * 0.8 - 0.5,
      vz: (this.random() - 0.5) * 0.8,
      age: 0,
      life: 0.7 + this.random() * 0.6,
    });
  }

  update(seconds: number, view: PixelView): void {
    for (let i = this.puffs.length - 1; i >= 0; i--) {
      const puff = this.puffs[i];
      puff.age += seconds;
      if (puff.age >= puff.life) {
        puff.mesh.visible = false;
        this.free.push(puff.mesh);
        this.puffs.splice(i, 1);
        continue;
      }
      puff.x += puff.vx * seconds;
      puff.z += puff.vz * seconds;
      puff.y += 2.2 * seconds;
      const young = puff.age < puff.life * 0.35;
      const old = puff.age > puff.life * 0.75;
      puff.mesh.scale.setScalar(young ? 1 : old ? 0.5 : 1.5);
      puff.mesh.position.set(puff.x, puff.y, puff.z);
      view.snap(puff.mesh.position);
    }
  }

  clear(): void {
    for (const puff of this.puffs) {
      puff.mesh.visible = false;
      this.free.push(puff.mesh);
    }
    this.puffs.length = 0;
  }
}
