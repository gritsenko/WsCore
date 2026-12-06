import * as THREE from 'three';
import { WalkerState, type CityNpc, type CityWalker } from '../CityBridge';
import { CarSnapshots, type CarPose } from '../CityPlayback';
import { carRadius } from '../Driving';
import { CarLook, trafficPaint } from '../world/CarModel';
import { walkerFacing, walkerMesh, walkerPose, WalkerPose } from '../world/WalkerModel';
import type { PixelView } from '../../voxel/PixelView';
import { voxelGeometry } from '../../voxel/VoxelMaterial';

type GroundTop = (x: number, z: number) => number;
type CarGeometry = (look: CarLook, color: number) => THREE.BufferGeometry;

interface NpcView {
  mesh: THREE.Mesh;
  snapshots: CarSnapshots;
  pose: CarPose;
  color: number;
  ghost: boolean;
  y: number;
}

/**
 * The city's traffic: NPC cars played back from snapshots like other drivers' cars. They
 * are obstacles for the own car — except "ghosts" (cars the server lets through after a
 * jam), which are drawn with every other pixel left out.
 */
export class TrafficViews {
  private readonly views = new Map<number, NpcView>();

  constructor(
    private readonly scene: THREE.Scene,
    private readonly solid: THREE.Material,
    private readonly ghost: THREE.Material,
    private readonly geometry: CarGeometry,
    private readonly groundTop: GroundTop
  ) {}

  get count(): number {
    return this.views.size;
  }

  sync(time: number, cars: readonly CityNpc[]): void {
    const seen = new Set<number>();
    for (const car of cars) {
      seen.add(car.id);
      let view = this.views.get(car.id);
      if (!view) {
        const mesh = new THREE.Mesh(
          this.geometry(CarLook.Civilian, trafficPaint(car.color)),
          this.solid
        );
        mesh.renderOrder = 2;
        mesh.receiveShadow = true;
        mesh.visible = false; // until update() has placed it
        this.scene.add(mesh);
        view = {
          mesh,
          snapshots: new CarSnapshots(),
          pose: { x: car.x, z: car.z, heading: car.heading, speed: car.speed },
          color: car.color,
          ghost: !car.ghost, // set below
          y: this.groundTop(car.x, car.z),
        };
        this.views.set(car.id, view);
      }
      if (view.color !== car.color) {
        view.color = car.color;
        view.mesh.geometry = this.geometry(CarLook.Civilian, trafficPaint(car.color));
      }
      if (view.ghost !== car.ghost) {
        view.ghost = car.ghost;
        view.mesh.material = car.ghost ? this.ghost : this.solid;
        view.mesh.castShadow = !car.ghost;
      }
      view.snapshots.push(time, {
        x: car.x,
        z: car.z,
        heading: car.heading,
        speed: car.speed,
      });
    }
    for (const [id, view] of this.views) {
      if (seen.has(id)) continue;
      this.scene.remove(view.mesh);
      this.views.delete(id);
    }
  }

  update(renderTime: number, seconds: number, view: PixelView, visible: boolean): void {
    for (const car of this.views.values()) {
      car.snapshots.sample(renderTime, car.pose);
      const ground = this.groundTop(car.pose.x, car.pose.z);
      car.y += (ground - car.y) * Math.min(1, seconds * 18);
      car.mesh.position.set(car.pose.x, car.y, car.pose.z);
      view.snap(car.mesh.position);
      car.mesh.rotation.y = -car.pose.heading;
      car.mesh.visible = visible;
    }
  }

  /**
   * How deep a car at (x, z) would be in a traffic car. What is drawn is the past (the
   * interpolation delay); the server collides with where the NPC is now, so each is moved
   * forward along its heading by what it drives in `aheadSeconds`.
   */
  depth(x: number, z: number, aheadSeconds: number): number {
    let depth = -Infinity;
    for (const { pose, ghost } of this.views.values()) {
      if (ghost) continue;
      const ahead = pose.speed * aheadSeconds;
      const nx = pose.x + Math.sin(pose.heading) * ahead;
      const nz = pose.z - Math.cos(pose.heading) * ahead;
      depth = Math.max(depth, 2 * carRadius - Math.hypot(x - nx, z - nz));
    }
    return depth;
  }

  /** Where the cars are drawn (for the minimap). */
  *poses(): IterableIterator<CarPose> {
    for (const view of this.views.values()) yield view.pose;
  }

  clear(): void {
    for (const view of this.views.values()) this.scene.remove(view.mesh);
    this.views.clear();
  }
}

interface WalkerView {
  mesh: THREE.Mesh;
  snapshots: CarSnapshots;
  pose: CarPose;
  state: WalkerState;
  look: number;
  shown: WalkerPose | -1;
}

/** Pedestrians: small voxel figures on the pixel grid, facing one of four ways. */
export class WalkerViews {
  private readonly views = new Map<number, WalkerView>();
  private readonly geometries = new Map<number, THREE.BufferGeometry>();

  constructor(
    private readonly scene: THREE.Scene,
    private readonly material: THREE.Material,
    private readonly groundTop: GroundTop
  ) {}

  get count(): number {
    return this.views.size;
  }

  private geometry(look: number, pose: WalkerPose): THREE.BufferGeometry {
    const key = (look & 0xff) * 8 + pose;
    let geometry = this.geometries.get(key);
    if (!geometry) {
      geometry = voxelGeometry(walkerMesh(look, pose));
      this.geometries.set(key, geometry);
    }
    return geometry;
  }

  sync(time: number, walkers: readonly CityWalker[]): void {
    const seen = new Set<number>();
    for (const walker of walkers) {
      seen.add(walker.id);
      let view = this.views.get(walker.id);
      if (!view) {
        const mesh = new THREE.Mesh(this.geometry(walker.look, WalkerPose.Stand), this.material);
        mesh.renderOrder = 2;
        mesh.receiveShadow = true;
        mesh.visible = false;
        this.scene.add(mesh);
        view = {
          mesh,
          snapshots: new CarSnapshots(),
          pose: { x: walker.x, z: walker.z, heading: walker.heading, speed: 0 },
          state: walker.state,
          look: walker.look,
          shown: -1,
        };
        this.views.set(walker.id, view);
      }
      if (view.look !== walker.look) {
        view.look = walker.look;
        view.shown = -1;
      }
      view.state = walker.state;
      view.snapshots.push(time, { x: walker.x, z: walker.z, heading: walker.heading, speed: 0 });
    }
    for (const [id, view] of this.views) {
      if (seen.has(id)) continue;
      this.scene.remove(view.mesh);
      this.views.delete(id);
    }
  }

  update(renderTime: number, now: number, view: PixelView, visible: boolean): void {
    for (const [id, walker] of this.views) {
      walker.snapshots.sample(renderTime, walker.pose);
      const pose = walkerPose(walker.state, now / 240 + id * 0.37);
      if (pose !== walker.shown) {
        walker.shown = pose;
        walker.mesh.geometry = this.geometry(walker.look, pose);
      }
      const { x, z } = walker.pose;
      walker.mesh.position.set(x, this.groundTop(x, z), z);
      view.snap(walker.mesh.position);
      walker.mesh.rotation.y = -walkerFacing(walker.pose.heading);
      walker.mesh.visible = visible;
    }
  }

  clear(): void {
    for (const view of this.views.values()) this.scene.remove(view.mesh);
    this.views.clear();
  }
}
