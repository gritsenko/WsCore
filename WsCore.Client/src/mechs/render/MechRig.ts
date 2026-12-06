import * as THREE from 'three';
import { meshModel } from '../../voxel/Mesher';
import { voxelGeometry } from '../../voxel/VoxelMaterial';
import { voxelSize } from '../../voxel/VoxelModel';
import { mechSpec } from '../Rules';
import { arenaPalette, paintOf } from '../world/Materials';
import { mechDesign, wreckModel, type MechDesign, type PartDef } from '../world/MechModel';

/**
 * Two-bone IK in a plane: the joint angles that put the end of `upper` + `lower` at `target`
 * (distance `reach` from the root, at angle `toward` from the rest direction). `bendBack` flips
 * which way the middle joint bends. Returns [root, middle] angles.
 */
export function twoBone(
  upper: number,
  lower: number,
  reach: number,
  toward: number,
  bendBack: boolean
): [number, number] {
  const d = Math.min(upper + lower - 1e-3, Math.max(Math.abs(upper - lower) + 1e-3, reach));
  const a = Math.acos(
    Math.min(1, Math.max(-1, (upper * upper + d * d - lower * lower) / (2 * upper * d)))
  );
  const k =
    Math.PI -
    Math.acos(
      Math.min(1, Math.max(-1, (upper * upper + lower * lower - d * d) / (2 * upper * lower)))
    );
  return bendBack ? [toward - a, k] : [toward + a, -k];
}

/**
 * Where a foot is in its step, relative to its rest point along the walking direction:
 * planted (moving back under the body) for the first half of the cycle, swinging forward and
 * lifted for the second. `phase` 0..1.
 */
export function footOffset(
  phase: number,
  stride: number,
  lift: number
): { along: number; up: number } {
  const p = phase - Math.floor(phase);
  if (p < 0.5) return { along: stride / 2 - stride * (p / 0.5), up: 0 };
  const t = (p - 0.5) / 0.5;
  const eased = t * t * (3 - 2 * t);
  return { along: -stride / 2 + stride * eased, up: lift * Math.sin(Math.PI * t) };
}

const geometryCache = new Map<string, THREE.BufferGeometry>();

function partGeometry(key: string, part: PartDef, paint: number): THREE.BufferGeometry {
  const id = `${key}:${paint}`;
  let geometry = geometryCache.get(id);
  if (!geometry) {
    const [px, py, pz] = part.pivot;
    geometry = voxelGeometry(
      meshModel(part.model, { palette: arenaPalette(paint), voxelSize, origin: [-px, -py, -pz] })
    );
    geometryCache.set(id, geometry);
  }
  return geometry;
}

interface LegRig {
  root: THREE.Group;
  joint: THREE.Group;
  knee: THREE.Group;
  foot: THREE.Group | null;
  at: THREE.Vector3;
  rest: THREE.Vector3;
  phase: number;
}

/** What drives a rig each frame. Headings in radians (0 = towards −z, clockwise from above). */
export interface RigPose {
  x: number;
  y: number;
  z: number;
  vx: number;
  vz: number;
  legs: number;
  torso: number;
  dead: boolean;
}

/**
 * A mech as a three.js hierarchy of voxel parts that walks: the hips turn with the legs'
 * heading, the torso on its own; feet stay planted while the body moves over them and swing
 * forward in turn, the legs solved by two-bone IK.
 */
export class MechRig {
  readonly group = new THREE.Group();
  readonly design: MechDesign;
  private readonly hips = new THREE.Group();
  private readonly torso = new THREE.Group();
  private readonly guns: { group: THREE.Group; rest: THREE.Vector3 }[] = [];
  private readonly legs: LegRig[] = [];
  private readonly wreck: THREE.Mesh;
  private readonly alive = new THREE.Group();
  private cycle = 0;
  private amount = 0;
  private recoil = 0;
  private gunTurn = 0;
  private readonly target = new THREE.Vector3();

  constructor(
    readonly kind: number,
    readonly color: number,
    material: THREE.Material
  ) {
    const design = mechDesign(kind);
    this.design = design;
    const paint = paintOf(color);
    const mesh = (key: string, part: PartDef) => {
      const m = new THREE.Mesh(partGeometry(`${kind}:${key}`, part, paint), material);
      m.castShadow = true;
      m.receiveShadow = true;
      return m;
    };

    this.group.add(this.alive);
    this.alive.add(this.hips, this.torso);
    this.hips.add(mesh('pelvis', design.pelvis));
    this.torso.add(mesh('torso', design.torso));
    design.guns.forEach((gun, i) => {
      const group = new THREE.Group();
      const rest = new THREE.Vector3(...gun.at);
      group.position.copy(rest);
      group.add(mesh(`gun${i}`, gun.part));
      this.torso.add(group);
      this.guns.push({ group, rest });
    });

    for (const leg of design.legs) {
      const root = new THREE.Group();
      const joint = new THREE.Group();
      const knee = new THREE.Group();
      root.position.set(...leg.at);
      root.add(joint);
      joint.add(mesh('upper', leg.upper));
      joint.add(knee);
      knee.add(mesh('lower', leg.lower));
      let foot: THREE.Group | null = null;
      if (design.spider) {
        knee.position.set(design.upperLength, 0, 0);
      } else {
        knee.position.set(0, -design.upperLength, 0);
        if (leg.foot) {
          foot = new THREE.Group();
          foot.position.set(0, -design.lowerLength, 0);
          foot.add(mesh('foot', leg.foot));
          knee.add(foot);
        }
      }
      this.hips.add(root);
      this.legs.push({
        root,
        joint,
        knee,
        foot,
        at: new THREE.Vector3(...leg.at),
        rest: new THREE.Vector3(...leg.rest),
        phase: leg.phase,
      });
    }

    this.wreck = mesh('wreck', wreckModel(kind));
    this.wreck.visible = false;
    this.group.add(this.wreck);
  }

  /** A shot left a gun: it kicks back. */
  fired(): void {
    this.recoil = 1;
    this.gunTurn = (this.gunTurn + 1) % Math.max(1, this.guns.length);
  }

  /** Where muzzle `index` is in the world now (after `pose`). */
  muzzle(index: number, out: THREE.Vector3): THREE.Vector3 {
    const muzzles = this.design.muzzles;
    const m = muzzles[index % muzzles.length];
    out.set(m[0], m[1], m[2]);
    return this.torso.localToWorld(out);
  }

  get muzzleCount(): number {
    return this.design.muzzles.length;
  }

  pose(p: RigPose, dt: number): void {
    const d = this.design;
    this.group.position.set(p.x, p.y, p.z);
    this.alive.visible = !p.dead;
    this.wreck.visible = p.dead;
    if (p.dead) return;

    // How far along the walk: by the speed along where the legs face (they turn to the walk).
    const spec = mechSpec(this.kind);
    const fx = Math.sin(p.legs);
    const fz = -Math.cos(p.legs);
    const along = p.vx * fx + p.vz * fz;
    const speed = Math.hypot(p.vx, p.vz);
    const wanted = Math.min(1, speed / spec.speed);
    this.amount += (wanted - this.amount) * Math.min(1, dt * 8);
    const stride = d.stride * Math.max(0.35, this.amount);
    // A full cycle is two steps; a dash is faster than a walk but the feet only patter.
    this.cycle += (Math.min(speed, spec.speed * 1.3) * dt) / (2 * stride);
    const direction = along >= -0.1 ? 1 : -1;

    const bob =
      d.bob * this.amount * Math.abs(Math.sin(this.cycle * Math.PI * 2 * (d.spider ? 2 : 1)));
    this.hips.position.y = d.hipHeight - bob;
    this.hips.rotation.y = -p.legs;
    this.torso.position.y = d.hipHeight + d.torsoY - bob;
    this.torso.rotation.y = -p.torso;
    this.torso.rotation.z = Math.sin(this.cycle * Math.PI * 2) * 0.035 * this.amount;

    this.recoil = Math.max(0, this.recoil - dt * 7);
    this.guns.forEach((gun, i) => {
      const kick = i === this.gunTurn || this.guns.length === 1 ? this.recoil : this.recoil * 0.3;
      gun.group.position.set(gun.rest.x, gun.rest.y, gun.rest.z + kick * 0.18);
    });

    for (const leg of this.legs) {
      const step = footOffset(this.cycle + leg.phase, stride, d.lift);
      const reach = step.along * this.amount * direction;
      const lift = step.up * this.amount;
      // The foot in the hips' frame (forward is −z), then relative to the hip joint; the hips
      // bob, the feet stay on the ground.
      this.target.set(leg.rest.x, leg.rest.y + bob + lift, leg.rest.z - reach).sub(leg.at);
      if (d.spider) {
        const out = Math.hypot(this.target.x, this.target.z);
        leg.root.rotation.y = Math.atan2(-this.target.z, this.target.x);
        const [hip, knee] = twoBone(
          d.upperLength,
          d.lowerLength,
          Math.hypot(out, this.target.y),
          Math.atan2(this.target.y, out),
          false
        );
        leg.joint.rotation.z = hip;
        leg.knee.rotation.z = knee;
      } else {
        const forward = -this.target.z;
        const down = -this.target.y;
        const [hip, knee] = twoBone(
          d.upperLength,
          d.lowerLength,
          Math.hypot(forward, down),
          Math.atan2(forward, down),
          d.kneesBack
        );
        leg.joint.rotation.x = hip;
        leg.knee.rotation.x = knee;
        if (leg.foot) leg.foot.rotation.x = -(hip + knee);
      }
    }
  }

  dispose(): void {
    this.group.removeFromParent();
  }
}
