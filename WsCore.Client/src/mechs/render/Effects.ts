import * as THREE from 'three';
import { meshModel } from '../../voxel/Mesher';
import type { PixelView } from '../../voxel/PixelView';
import { voxelGeometry } from '../../voxel/VoxelMaterial';
import { VoxelModel, voxelSize } from '../../voxel/VoxelModel';
import type { ShotTrack, ShotTracks } from '../net/Snapshots';
import { WeaponKind } from '../net/Wire';
import { arenaPalette, M } from '../world/Materials';
import type { Particles } from './Particles';

/**
 * Pixel art's see-through: every other pixel of the low-resolution picture is left out, so a
 * dome reads as a screen of light without blending.
 */
export function ditherMaterial(color: number): THREE.MeshBasicMaterial {
  const material = new THREE.MeshBasicMaterial({
    color,
    side: THREE.DoubleSide,
    depthWrite: false,
  });
  material.customProgramCacheKey = () => 'dither';
  material.onBeforeCompile = shader => {
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <clipping_planes_fragment>',
      `#include <clipping_planes_fragment>
       if (mod(floor(gl_FragCoord.x) + floor(gl_FragCoord.y), 2.0) > 0.5) discard;`
    );
  };
  return material;
}

interface ShotView {
  group: THREE.Group;
  kind: number;
}

/** The shots in flight: tracers, plasma balls, rockets with smoke. */
export class ShotViews {
  private readonly views = new Map<number, ShotView>();
  private readonly free: ShotView[][] = [[], [], []];
  private readonly materials = {
    tracer: new THREE.MeshBasicMaterial({ color: 0xfff0a0 }),
    plasma: new THREE.MeshBasicMaterial({ color: 0x9ff6ff }),
    plasmaCore: new THREE.MeshBasicMaterial({ color: 0xffffff }),
    rocket: new THREE.MeshBasicMaterial({ color: 0x3a3e44 }),
    flame: new THREE.MeshBasicMaterial({ color: 0xffa040 }),
  };
  private readonly geometries = {
    tracer: new THREE.BoxGeometry(0.125, 0.125, 0.75),
    plasma: new THREE.BoxGeometry(0.375, 0.375, 0.5),
    core: new THREE.BoxGeometry(0.2, 0.2, 0.3),
    rocket: new THREE.BoxGeometry(0.25, 0.25, 0.5),
    flame: new THREE.BoxGeometry(0.2, 0.2, 0.2),
  };
  private readonly point = new THREE.Vector3();
  private trail = 0;

  constructor(
    private readonly scene: THREE.Scene,
    private readonly particles: Particles,
    private readonly height: (kind: number) => number
  ) {}

  private make(kind: number): ShotView {
    const pooled = this.free[kind]?.pop();
    if (pooled) {
      pooled.group.visible = true;
      return pooled;
    }
    const group = new THREE.Group();
    const g = this.geometries;
    const m = this.materials;
    if (kind === WeaponKind.Mg) group.add(new THREE.Mesh(g.tracer, m.tracer));
    else if (kind === WeaponKind.Plasma) {
      group.add(new THREE.Mesh(g.plasma, m.plasma), new THREE.Mesh(g.core, m.plasmaCore));
    } else {
      const flame = new THREE.Mesh(g.flame, m.flame);
      flame.position.z = 0.32;
      group.add(new THREE.Mesh(g.rocket, m.rocket), flame);
    }
    this.scene.add(group);
    return { group, kind };
  }

  update(time: number, tracks: ShotTracks, seconds: number, view: PixelView): void {
    this.trail += seconds;
    const puff = this.trail > 0.03;
    if (puff) this.trail = 0;
    const seen = new Set<number>();
    for (const track of tracks.tracks.values()) {
      const at = tracks.at(track, time);
      if (!at) continue;
      seen.add(track.id);
      let shot = this.views.get(track.id);
      if (!shot) {
        shot = this.make(track.kind);
        this.views.set(track.id, shot);
      }
      this.place(shot, track, at.x, at.z, view);
      if (puff) this.trailOf(track, at.x, at.z);
    }
    for (const [id, shot] of this.views) {
      if (seen.has(id)) continue;
      shot.group.visible = false;
      this.free[shot.kind]?.push(shot);
      this.views.delete(id);
    }
  }

  private place(shot: ShotView, track: ShotTrack, x: number, z: number, view: PixelView): void {
    this.point.set(x, this.height(track.kind), z);
    view.snap(this.point);
    shot.group.position.copy(this.point);
    shot.group.rotation.y = -track.angle;
  }

  private trailOf(track: ShotTrack, x: number, z: number): void {
    const y = this.height(track.kind);
    if (track.kind === WeaponKind.Rockets) {
      this.particles.smoke(x - Math.sin(track.angle) * 0.4, y, z + Math.cos(track.angle) * 0.4);
    } else if (track.kind === WeaponKind.Plasma) {
      this.particles.emit({
        x,
        y,
        z,
        life: 0.18,
        size: 0.25,
        endSize: 0.125,
        color: 0x6fe8ff,
        endColor: 0x2a6f9a,
      });
    }
  }

  clear(): void {
    for (const shot of this.views.values()) {
      shot.group.visible = false;
      this.free[shot.kind]?.push(shot);
    }
    this.views.clear();
  }
}

/** A guard's dome: a dithered sphere and a ring on the ground. */
export class Dome {
  readonly group = new THREE.Group();
  private age = 0;

  constructor(radius: number, material: THREE.Material, ringMaterial: THREE.Material) {
    const sphere = new THREE.Mesh(new THREE.IcosahedronGeometry(radius, 1), material);
    sphere.position.y = 0.2;
    sphere.scale.y = 0.8;
    const ring = new THREE.Mesh(new THREE.RingGeometry(radius - 0.25, radius, 40), ringMaterial);
    ring.rotation.x = -Math.PI / 2;
    ring.position.y = 0.06;
    this.group.add(sphere, ring);
    this.group.visible = false;
  }

  show(on: boolean, seconds: number): void {
    if (on && !this.group.visible) this.age = 0;
    this.group.visible = on;
    if (!on) return;
    this.age += seconds;
    // Grows in for a moment, then breathes.
    const grow = Math.min(1, this.age / 0.15);
    this.group.scale.setScalar(grow * (1 + Math.sin(this.age * 9) * 0.02));
    this.group.rotation.y += seconds * 0.6;
  }
}

/** The repair kits over their pads: a white box with green crosses, bobbing, there or not. */
export class KitViews {
  private readonly meshes: THREE.Mesh[] = [];
  private time = 0;

  constructor(
    scene: THREE.Scene,
    material: THREE.Material,
    private readonly points: readonly { x: number; z: number }[],
    private readonly groundAt: (x: number, z: number) => number
  ) {
    const model = new VoxelModel(5, 5, 5);
    model.box(0, 0, 0, 4, 4, 4, (x, y, z) => {
      const onX = x === 0 || x === 4;
      const onZ = z === 0 || z === 4;
      const onY = y === 4;
      const cross = (a: number, b: number) =>
        (a === 2 && b >= 1 && b <= 3) || (b === 2 && a >= 1 && a <= 3);
      if ((onX && cross(y, z)) || (onZ && cross(x, y)) || (onY && cross(x, z))) return M.KitCross;
      return M.ConcreteLight;
    });
    const geometry = voxelGeometry(
      meshModel(model, { palette: arenaPalette(), voxelSize, origin: [-2.5, -2.5, -2.5] })
    );
    for (let i = 0; i < points.length; i++) {
      const mesh = new THREE.Mesh(geometry, material);
      mesh.castShadow = true;
      scene.add(mesh);
      this.meshes.push(mesh);
    }
  }

  update(mask: number, seconds: number, view: PixelView): void {
    this.time += seconds;
    this.meshes.forEach((mesh, i) => {
      const p = this.points[i];
      mesh.visible = (mask & (1 << i)) !== 0;
      mesh.position.set(p.x, this.groundAt(p.x, p.z) + 1 + Math.sin(this.time * 2 + i) * 0.15, p.z);
      view.snap(mesh.position);
      mesh.rotation.y = this.time * 1.2 + i;
    });
  }
}
