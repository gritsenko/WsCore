import * as THREE from 'three';
import type { PixelView } from '../../voxel/PixelView';

export interface ParticleSpec {
  x: number;
  y: number;
  z: number;
  vx?: number;
  vy?: number;
  vz?: number;
  /** Seconds. */
  life: number;
  /** Edge in world units at birth and at death. */
  size: number;
  endSize?: number;
  color: number;
  /** Colour it turns to by the end (fire going to smoke). */
  endColor?: number;
  /** Units per second² downwards (negative rises). */
  gravity?: number;
  /** Share of speed lost per second. */
  drag?: number;
  /** Stops on the ground instead of falling through. */
  bounce?: boolean;
}

interface Particle extends Required<Omit<ParticleSpec, 'endColor'>> {
  age: number;
  from: THREE.Color;
  to: THREE.Color;
}

const capacity = 1400;

/**
 * Every short-lived cube of the battle — smoke, sparks, fire, debris, the glow of a repair —
 * in one instanced mesh, each cube on the pixel grid so it reads as pixel art. Unlit.
 */
export class Particles {
  private readonly mesh: THREE.InstancedMesh;
  private readonly live: Particle[] = [];
  private readonly matrix = new THREE.Matrix4();
  private readonly position = new THREE.Vector3();
  private readonly scale = new THREE.Vector3();
  private readonly color = new THREE.Color();
  private readonly identity = new THREE.Quaternion();
  private seed = 7;

  constructor(
    scene: THREE.Scene,
    private readonly groundAt: (x: number, z: number) => number
  ) {
    this.mesh = new THREE.InstancedMesh(
      new THREE.BoxGeometry(1, 1, 1),
      new THREE.MeshBasicMaterial({ color: 0xffffff }),
      capacity
    );
    this.mesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(capacity * 3), 3);
    this.mesh.frustumCulled = false;
    this.mesh.count = 0;
    this.mesh.renderOrder = 4;
    scene.add(this.mesh);
  }

  random(): number {
    this.seed = (this.seed * 16807) % 2147483647;
    return this.seed / 2147483647;
  }

  /** −1..1 */
  spread(): number {
    return this.random() * 2 - 1;
  }

  emit(spec: ParticleSpec): void {
    if (this.live.length >= capacity) this.live.shift();
    this.live.push({
      vx: 0,
      vy: 0,
      vz: 0,
      gravity: 0,
      drag: 0,
      bounce: false,
      endSize: spec.size,
      ...spec,
      age: 0,
      from: new THREE.Color(spec.color),
      to: new THREE.Color(spec.endColor ?? spec.color),
    });
  }

  update(seconds: number, view: PixelView): void {
    let n = 0;
    for (let i = this.live.length - 1; i >= 0; i--) {
      const p = this.live[i];
      p.age += seconds;
      if (p.age >= p.life) {
        this.live.splice(i, 1);
        continue;
      }
      const keep = Math.max(0, 1 - p.drag * seconds);
      p.vx *= keep;
      p.vz *= keep;
      p.vy = p.vy * keep - p.gravity * seconds;
      p.x += p.vx * seconds;
      p.y += p.vy * seconds;
      p.z += p.vz * seconds;
      if (p.bounce) {
        const floor = this.groundAt(p.x, p.z);
        if (p.y < floor) {
          p.y = floor;
          p.vy = Math.abs(p.vy) * 0.3;
          p.vx *= 0.6;
          p.vz *= 0.6;
        }
      }
    }
    for (const p of this.live) {
      const t = p.age / p.life;
      // Sizes in whole voxels (0.125 steps), so cubes stay crisp.
      const size = Math.max(0.125, Math.round((p.size + (p.endSize - p.size) * t) * 8) / 8);
      this.position.set(p.x, p.y, p.z);
      view.snap(this.position);
      this.matrix.compose(this.position, this.identity, this.scale.setScalar(size));
      this.mesh.setMatrixAt(n, this.matrix);
      this.color.copy(p.from).lerp(p.to, t);
      this.mesh.setColorAt(n, this.color);
      n++;
    }
    this.mesh.count = n;
    this.mesh.instanceMatrix.needsUpdate = true;
    if (this.mesh.instanceColor) this.mesh.instanceColor.needsUpdate = true;
  }

  clear(): void {
    this.live.length = 0;
    this.mesh.count = 0;
  }

  // ---- recipes ------------------------------------------------------------------------------

  sparks(x: number, y: number, z: number, count = 5, color = 0xffd36a): void {
    for (let i = 0; i < count; i++) {
      this.emit({
        x,
        y,
        z,
        vx: this.spread() * 5,
        vy: 2 + this.random() * 4,
        vz: this.spread() * 5,
        life: 0.15 + this.random() * 0.2,
        size: 0.125,
        color,
        endColor: 0xff6a20,
        gravity: 14,
      });
    }
  }

  burst(x: number, y: number, z: number, color: number, count = 10): void {
    for (let i = 0; i < count; i++) {
      this.emit({
        x,
        y,
        z,
        vx: this.spread() * 4,
        vy: this.spread() * 3 + 1,
        vz: this.spread() * 4,
        life: 0.2 + this.random() * 0.25,
        size: 0.375,
        endSize: 0.125,
        color: 0xffffff,
        endColor: color,
        drag: 4,
      });
    }
  }

  explosion(x: number, y: number, z: number, scale = 1): void {
    const fire = Math.round(14 * scale);
    for (let i = 0; i < fire; i++) {
      this.emit({
        x: x + this.spread() * 0.4 * scale,
        y: y + this.random() * 0.4 * scale,
        z: z + this.spread() * 0.4 * scale,
        vx: this.spread() * 3.5 * scale,
        vy: 1 + this.random() * 3 * scale,
        vz: this.spread() * 3.5 * scale,
        life: 0.35 + this.random() * 0.35,
        size: 0.5 * scale,
        endSize: 0.25,
        color: 0xfff1a0,
        endColor: 0xd2401c,
        drag: 3,
      });
    }
    for (let i = 0; i < fire; i++) {
      this.emit({
        x: x + this.spread() * 0.6 * scale,
        y: y + 0.3,
        z: z + this.spread() * 0.6 * scale,
        vx: this.spread() * 1.2,
        vy: 1.5 + this.random() * 1.5,
        vz: this.spread() * 1.2,
        life: 0.9 + this.random() * 0.9,
        size: 0.375 * scale,
        endSize: 0.75 * scale,
        color: 0x6d625a,
        endColor: 0x3a3634,
        drag: 1.5,
        gravity: -0.6,
      });
    }
  }

  debris(x: number, y: number, z: number, colors: number[], count = 16): void {
    for (let i = 0; i < count; i++) {
      this.emit({
        x,
        y: y + 0.5,
        z,
        vx: this.spread() * 6,
        vy: 3 + this.random() * 6,
        vz: this.spread() * 6,
        life: 1.2 + this.random() * 0.8,
        size: this.random() < 0.3 ? 0.375 : 0.25,
        color: colors[i % colors.length],
        gravity: 18,
        bounce: true,
      });
    }
  }

  smoke(x: number, y: number, z: number, dark = false): void {
    this.emit({
      x: x + this.spread() * 0.3,
      y,
      z: z + this.spread() * 0.3,
      vx: this.spread() * 0.4 - 0.3,
      vy: 1.6,
      vz: this.spread() * 0.4,
      life: 0.9 + this.random() * 0.6,
      size: 0.25,
      endSize: 0.5,
      color: dark ? 0x4a4542 : 0x8e857d,
      endColor: dark ? 0x2c2a29 : 0x5d5751,
      drag: 1,
    });
  }
}
