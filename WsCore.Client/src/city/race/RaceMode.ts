import * as THREE from 'three';
import {
  RacePhase,
  RacerFlag,
  ShotKind,
  type RaceFrame,
  type RaceResult,
  type RaceSelf,
  type RaceState,
  type Racer,
} from '../net/Wire';
import { carSpec, harmlessImpact, PredictedCar, velocity, type CarSpec } from '../Driving';
import { CarSnapshots, CityPlayback, type CarPose } from '../CityPlayback';
import { Suspension } from '../render/Suspension';
import { SkidMarks } from '../render/SkidMarks';
import { CarLook, damageStep, playerLook } from '../world/CarModel';
import { carPaint } from '../world/Paint';
import { Particles } from '../../mechs/render/Particles';
import { Smoke } from '../../voxel/Smoke';
import { PixelView, unitsPerPixel } from '../../voxel/PixelView';
import { voxelGeometry } from '../../voxel/VoxelMaterial';
import type { MeshData } from '../../voxel/Mesher';
import { buildStadium } from './StadiumWorld';
import { bulletMesh, mineMesh, pickupMesh, rocketMesh } from './RaceModels';
import { raceRules, raceTrack, trackData, TrackCollision } from './Track';

/** What the page lends the race: the view, the materials, the car meshes, the name tags. */
export interface RaceHost {
  view: PixelView;
  material: THREE.Material;
  /** For what may stand between the camera and a car (the start gantry): see-through there. */
  occluderMaterial: THREE.Material;
  ownXray: THREE.Material;
  otherXray: THREE.Material;
  carGeometry(look: CarLook, color: number, step?: 0 | 1 | 2): THREE.BufferGeometry;
  tags: HTMLElement;
}

interface RaceCarView {
  group: THREE.Group;
  chassis: THREE.Group;
  body: THREE.Mesh;
  xray: THREE.Mesh;
  shield: THREE.Mesh;
  suspension: Suspension;
  snapshots: CarSnapshots;
  pose: CarPose;
  y: number;
  look: CarLook;
  color: number;
  step: 0 | 1 | 2;
  hp: number;
  flags: number;
  tag: HTMLElement | null;
  name: string;
}

interface ShotView {
  mesh: THREE.Mesh;
  kind: ShotKind;
  x: number;
  z: number;
  heading: number;
  /** When its position arrived (page time). */
  at: number;
}

interface MineView {
  mesh: THREE.Mesh;
  armed: boolean;
  x: number;
  z: number;
  since: number;
}

const suspensionPivot = 0.6;
const sunDirection = new THREE.Vector3(-0.5, 0.72, -0.2).normalize();
const shadowMapSize = 2048;
const shakeMs = 300;
/** No race frame for this long: a stalled link, the keys are let go. */
const stallMs = 400;
const shotSpeed = [raceRules.weapons[0].speed, raceRules.weapons[1].speed];

/**
 * The stadium's race on the page: its own scene in the same pixel view — the track, the cars
 * (the own one predicted with the track's walls, the others played back), the bullets and
 * rockets, the mines, the bonuses, explosions and sparks. The lobby before the start shows the
 * empty grid. Everything is built once, on the first race, and kept for the next.
 */
export class RaceMode {
  state: RaceState | null = null;
  self: RaceSelf | null = null;
  results: RaceResult[] | null = null;
  /** The own racer (= this connection's id, from the welcome). */
  ownId = 0;

  private scene: THREE.Scene | null = null;
  private groundTop: (x: number, z: number) => number = () => 0;
  private sun: THREE.DirectionalLight | null = null;
  private sunRight = new THREE.Vector3();
  private sunUp = new THREE.Vector3();
  private shadowHalf = 0;
  private particles: Particles | null = null;
  private smoke: Smoke | null = null;
  private skids: SkidMarks | null = null;
  private readonly cars = new Map<number, RaceCarView>();
  private readonly shots = new Map<number, ShotView>();
  private readonly mines = new Map<number, MineView>();
  private bonuses: THREE.Mesh[] = [];
  private bonusThere: boolean[] = [];
  private geometries = new Map<string, THREE.BufferGeometry>();
  private readonly playback = new CityPlayback();
  private local: PredictedCar | null = null;
  private readonly collision = new TrackCollision(raceTrack, () => this.obstacles());
  private readonly obstacleList: CarPose[] = [];
  private frame: RaceFrame | null = null;
  private frameAt = -Infinity;
  private stateAt = -Infinity;
  private selfAt = -Infinity;
  private startedAt = -Infinity;
  private ownFlags = 0;
  private shakeFrom = -Infinity;
  private shakePower = 0;
  private framed = false;

  private readonly focus = new THREE.Vector3();
  private readonly shaken = new THREE.Vector3();
  private readonly lead = new THREE.Vector3();
  private readonly goal = new THREE.Vector3();
  private readonly shadowFocus = new THREE.Vector3();
  private readonly point = new THREE.Vector3();
  private readonly screen = { x: 0, y: 0 };

  constructor(private readonly host: RaceHost) {}

  /** In a race (its lobby included): the city is not drawn. */
  get active(): boolean {
    return this.state !== null && this.state.raceId !== 0 && this.state.phase !== RacePhase.Over;
  }

  /** The race is under way (keys carry the weapons). */
  get racing(): boolean {
    return this.active && this.state!.phase !== RacePhase.Gathering;
  }

  /** The own car, as drawn (for the touch stick and the camera). */
  get ownPose(): CarPose | null {
    return this.cars.get(this.ownId)?.pose ?? null;
  }

  get finished(): boolean {
    return (this.ownFlags & RacerFlag.Finished) !== 0;
  }

  /** Seconds left of the phase now, from the newest word on it. */
  phaseLeft(now: number): number {
    const fromFrame = this.frame && this.frameAt >= this.stateAt;
    const left = fromFrame ? this.frame!.phaseLeft : (this.state?.phaseLeft ?? 0);
    const since = (now - (fromFrame ? this.frameAt : this.stateAt)) / 1000;
    return left > 0 ? Math.max(0, left - since) : 0;
  }

  sinceStart(now: number): number {
    return (now - this.startedAt) / 1000;
  }

  selfAge(now: number): number {
    return Math.max(0, (now - this.selfAt) / 1000);
  }

  onState(state: RaceState): void {
    const now = performance.now();
    const fresh = state.raceId !== this.state?.raceId;
    if (state.phase === RacePhase.Racing && this.state?.phase !== RacePhase.Racing)
      this.startedAt = now;
    this.state = state;
    this.stateAt = now;
    if (fresh) this.reset();
    if (!this.active) {
      this.reset();
      return;
    }
    this.build();
  }

  onSelf(self: RaceSelf): void {
    if (this.self && self.hp < this.self.hp - 1)
      this.shake(performance.now(), 2 + (this.self.hp - self.hp) / 6);
    this.self = self;
    this.selfAt = performance.now();
  }

  onResults(results: RaceResult[]): void {
    this.results = results;
  }

  onFrame(frame: RaceFrame): void {
    if (!this.active || !this.scene) return;
    const now = performance.now();
    if (!this.playback.observe(frame.serverTimeMs, now)) return;
    if (
      frame.phase === RacePhase.Racing &&
      this.frame?.phase !== RacePhase.Racing &&
      this.startedAt < this.stateAt
    )
      this.startedAt = now;
    this.frame = frame;
    this.frameAt = now;

    const seen = new Set<number>();
    for (const racer of frame.racers) {
      seen.add(racer.id);
      const car = this.cars.get(racer.id) ?? this.addCar(racer);
      this.dress(car, racer);
      const down = (racer.flags & RacerFlag.Down) !== 0;
      if (down && (car.flags & RacerFlag.Down) === 0)
        this.boom(car.pose.x, car.y, car.pose.z, 1.4, car.color);
      else if (!down && racer.hp < car.hp) {
        this.particles?.sparks(racer.x, car.y + 1, racer.z, 6);
      }
      car.hp = racer.hp;
      car.flags = racer.flags;
      if (racer.id === this.ownId) {
        this.ownFlags = racer.flags;
        const pose = {
          x: racer.x,
          z: racer.z,
          heading: racer.heading,
          speed: racer.speed,
          slip: racer.slip,
        };
        if (!this.local || down)
          this.local = new PredictedCar({ ...pose, model: racer.model, damage: 0 });
        else this.local.reconcile(pose, frame.serverTimeMs);
        this.local.setSpec(
          this.boosted(carSpec(racer.model), (racer.flags & RacerFlag.Nitro) !== 0)
        );
      } else {
        car.snapshots.push(frame.serverTimeMs, racer);
      }
    }
    for (const [id, car] of this.cars) if (!seen.has(id)) this.dropCar(id, car);

    // Shots: kept where the frame put them and flown on from there; a rocket gone went off.
    const shots = new Set<number>();
    for (const shot of frame.shots) {
      shots.add(shot.id);
      let view = this.shots.get(shot.id);
      if (!view) {
        const mesh = new THREE.Mesh(
          this.geometry(`shot${shot.kind}`, () =>
            shot.kind === ShotKind.Rocket ? rocketMesh() : bulletMesh()
          ),
          this.host.material
        );
        this.scene.add(mesh);
        view = { mesh, kind: shot.kind, x: shot.x, z: shot.z, heading: shot.heading, at: now };
        this.shots.set(shot.id, view);
        if (shot.kind === ShotKind.Bullet)
          this.particles?.sparks(shot.x, this.groundTop(shot.x, shot.z) + 1, shot.z, 2, 0xfff2a0);
      }
      Object.assign(view, { x: shot.x, z: shot.z, heading: shot.heading, at: now });
    }
    for (const [id, view] of this.shots) {
      if (shots.has(id)) continue;
      const { x, z } = this.flown(view, now);
      if (view.kind === ShotKind.Rocket) this.boom(x, this.groundTop(x, z) + 0.5, z, 1);
      else this.particles?.sparks(x, this.groundTop(x, z) + 0.8, z, 3);
      this.scene.remove(view.mesh);
      this.shots.delete(id);
    }

    const mines = new Set<number>();
    for (const mine of frame.mines) {
      mines.add(mine.id);
      let view = this.mines.get(mine.id);
      if (!view) {
        const mesh = new THREE.Mesh(this.mineGeometry(mine.armed), this.host.material);
        mesh.position.set(mine.x, this.groundTop(mine.x, mine.z), mine.z);
        this.host.view.snap(mesh.position);
        this.scene.add(mesh);
        view = { mesh, armed: mine.armed, x: mine.x, z: mine.z, since: now };
        this.mines.set(mine.id, view);
      }
      if (view.armed !== mine.armed) {
        view.armed = mine.armed;
        view.mesh.geometry = this.mineGeometry(mine.armed);
      }
    }
    const mineLife = raceRules.weapons[2].life ?? 40;
    for (const [id, view] of this.mines) {
      if (mines.has(id)) continue;
      // Gone before its time: it went off.
      if ((now - view.since) / 1000 < mineLife - 1)
        this.boom(view.x, this.groundTop(view.x, view.z) + 0.3, view.z, 1.2);
      this.scene.remove(view.mesh);
      this.mines.delete(id);
    }

    this.bonusThere = frame.bonuses;
  }

  /** Draws the race; `keys` are what the player holds (the own car is predicted with them). */
  draw(now: number, seconds: number, keys: number): void {
    const scene = this.scene;
    if (!scene) return;
    const view = this.host.view;
    const phase = this.frame?.phase ?? this.state?.phase ?? RacePhase.Gathering;
    const stalled = now - this.frameAt > stallMs;
    const renderTime = this.playback.renderTime(now);

    // The others first: the own car collides with them where they are drawn.
    for (const [id, car] of this.cars) {
      if (id === this.ownId) continue;
      car.snapshots.sample(renderTime, car.pose);
    }
    const own = this.cars.get(this.ownId);
    if (own && this.local) {
      const driving = phase === RacePhase.Racing && (own.flags & RacerFlag.Down) === 0 && !stalled;
      this.collision.follow(own.pose.x, own.pose.z);
      this.local.advance(seconds, driving ? keys : 0, this.collision.depth);
      this.local.pose(own.pose);
      const impact = this.local.takeImpact();
      if (impact >= harmlessImpact) this.shake(now, impact / 3);
    }
    for (const car of this.cars.values()) {
      const ground = this.groundTop(car.pose.x, car.pose.z);
      car.y += (ground - car.y) * Math.min(1, seconds * 18);
    }

    // The camera: on the own car (the lobby: the start line), led a little by its speed.
    if (own && this.local) {
      const ahead = Math.min(0.45, 0.25 + Math.abs(own.pose.speed) / 120) * own.pose.speed;
      this.goal.set(Math.sin(own.pose.heading) * ahead, 0, -Math.cos(own.pose.heading) * ahead);
      if (!this.framed) this.lead.copy(this.goal);
      this.framed = true;
      this.lead.lerp(this.goal, 1 - Math.exp(-seconds * 4));
      view.snap(this.focus.set(own.pose.x, own.y, own.pose.z)).add(this.lead);
    } else {
      const start = raceTrack.at(-12);
      view.snap(this.focus.set(start.x, this.groundTop(start.x, start.z), start.z));
    }
    this.shaken.copy(this.focus);
    const shakeLeft = 1 - (now - this.shakeFrom) / shakeMs;
    if (shakeLeft > 0) {
      const kick = () => Math.round((Math.random() * 2 - 1) * this.shakePower * shakeLeft);
      this.shaken.addScaledVector(view.right, kick() * unitsPerPixel);
      this.shaken.addScaledVector(view.up, kick() * unitsPerPixel);
    }

    for (const [id, car] of this.cars) {
      const down = (car.flags & RacerFlag.Down) !== 0;
      car.group.visible = !down;
      car.group.position.set(car.pose.x, car.y, car.pose.z);
      view.snap(car.group.position);
      car.group.rotation.y = -car.pose.heading;
      car.suspension.update(car.pose.heading, car.pose.speed, seconds);
      car.chassis.rotation.set(car.suspension.pitch, 0, car.suspension.roll);
      const shielded = (car.flags & RacerFlag.Shield) !== 0;
      car.shield.visible = shielded && Math.floor(now / 120) % 3 !== 0;
      if (down) continue;
      this.smoke?.emit(car.pose.x, car.y, car.pose.z, car.pose.heading, 100 - car.hp, seconds);
      const { x, z, heading, speed, slip = 0 } = car.pose;
      this.skids?.car(id, x, z, heading, speed, slip, id === this.ownId && (keys & 16) !== 0);
      if ((car.flags & RacerFlag.Nitro) !== 0 && Math.random() < seconds * 30) {
        const back = 2.2;
        this.particles?.burst(
          x - Math.sin(heading) * back,
          car.y + 0.6,
          z + Math.cos(heading) * back,
          0x7fd8ff,
          2
        );
      }
    }

    for (const shot of this.shots.values()) {
      const { x, z } = this.flown(shot, now);
      shot.mesh.position.set(x, this.groundTop(x, z) + 0.9, z);
      view.snap(shot.mesh.position);
      shot.mesh.rotation.y = -shot.heading;
      if (shot.kind === ShotKind.Rocket && Math.random() < seconds * 25)
        this.particles?.smoke(x, shot.mesh.position.y, z);
    }

    const bob = Math.sin(now / 300) * 0.25;
    this.bonuses.forEach((mesh, i) => {
      mesh.visible = this.bonusThere[i] ?? true;
      mesh.rotation.y = now / 600;
      const spot = trackData.bonuses[i];
      mesh.position.set(spot.x, this.groundTop(spot.x, spot.z) + 0.6 + bob, spot.z);
    });

    this.particles?.update(seconds, view);
    this.smoke?.update(seconds, view);
    this.skids?.update(seconds);
    this.placeSun();
    view.render(scene, this.shaken);

    for (const car of this.cars.values()) {
      if (!car.tag) continue;
      this.point.set(car.pose.x, car.y + 2.6, car.pose.z);
      view.toScreen(this.point, this.screen);
      car.tag.style.transform = `translate(${Math.round(this.screen.x)}px, ${Math.round(this.screen.y)}px)`;
      car.tag.hidden = !car.group.visible;
    }
  }

  /** The own car's speed for the speedometer (0 while not driving). */
  ownSpeed(): number {
    const pose = this.ownPose;
    return pose ? velocity(pose) : 0;
  }

  // ---- building ------------------------------------------------------------------------

  private build(): void {
    if (this.scene) return;
    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0x4a3c38);
    scene.add(new THREE.HemisphereLight(0xe0d0c8, 0x5a4a44, 1.7));
    const sun = new THREE.DirectionalLight(0xffdcb8, 2.4);
    sun.castShadow = true;
    sun.shadow.mapSize.set(shadowMapSize, shadowMapSize);
    sun.shadow.bias = -0.0004;
    sun.shadow.normalBias = 0.04;
    scene.add(sun, sun.target);
    const basis = new THREE.Matrix4().lookAt(
      sunDirection,
      new THREE.Vector3(),
      new THREE.Vector3(0, 1, 0)
    );
    this.sunRight.setFromMatrixColumn(basis, 0);
    this.sunUp.setFromMatrixColumn(basis, 1);
    this.sun = sun;

    const world = buildStadium();
    this.groundTop = world.groundTop;
    const add = (chunk: MeshData, material = this.host.material) => {
      const mesh = new THREE.Mesh(voxelGeometry(chunk), material);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      scene.add(mesh);
    };
    for (const chunk of world.chunks) add(chunk);
    for (const chunk of world.occluders) add(chunk, this.host.occluderMaterial);

    this.bonuses = trackData.bonuses.map(spot => {
      const mesh = new THREE.Mesh(
        this.geometry(`bonus${spot.kind}`, () => pickupMesh(spot.kind as 0 | 1 | 2 | 3)),
        this.host.material
      );
      mesh.castShadow = true;
      scene.add(mesh);
      return mesh;
    });
    this.particles = new Particles(scene, this.groundTop);
    this.smoke = new Smoke(scene);
    this.skids = new SkidMarks(scene, this.groundTop);
    this.scene = scene;
  }

  private geometry(key: string, make: () => MeshData): THREE.BufferGeometry {
    let geometry = this.geometries.get(key);
    if (!geometry) {
      geometry = voxelGeometry(make());
      this.geometries.set(key, geometry);
    }
    return geometry;
  }

  private mineGeometry(armed: boolean): THREE.BufferGeometry {
    return this.geometry(`mine${armed}`, () => mineMesh(armed));
  }

  private addCar(racer: Racer): RaceCarView {
    const look = playerLook(racer.model);
    const color = carPaint(racer.color, racer.id);
    const own = racer.id === this.ownId;
    const geometry = this.host.carGeometry(look, color);
    const xray = new THREE.Mesh(geometry, own ? this.host.ownXray : this.host.otherXray);
    xray.renderOrder = 1;
    const body = new THREE.Mesh(geometry, this.host.material);
    body.renderOrder = 2;
    body.castShadow = true;
    body.receiveShadow = true;
    const chassis = new THREE.Group();
    chassis.position.y = suspensionPivot;
    xray.position.y = body.position.y = -suspensionPivot;
    chassis.add(xray, body);
    const shield = new THREE.Mesh(
      new THREE.RingGeometry(2.3, 2.7, 24),
      new THREE.MeshBasicMaterial({
        color: 0x6fe8ff,
        transparent: true,
        opacity: 0.7,
        depthWrite: false,
      })
    );
    shield.rotation.x = -Math.PI / 2;
    shield.position.y = 0.15;
    shield.visible = false;
    const group = new THREE.Group();
    group.add(chassis, shield);
    this.scene!.add(group);
    const name = this.state?.entrants.find(e => e.id === racer.id)?.name ?? '';
    let tag: HTMLElement | null = null;
    if (!own) {
      tag = document.createElement('div');
      tag.className = 'tag';
      tag.textContent = name || 'Гонщик';
      this.host.tags.appendChild(tag);
    }
    const car: RaceCarView = {
      group,
      chassis,
      body,
      xray,
      shield,
      suspension: new Suspension(),
      snapshots: new CarSnapshots(),
      pose: { x: racer.x, z: racer.z, heading: racer.heading, speed: 0, slip: 0 },
      y: this.groundTop(racer.x, racer.z),
      look,
      color,
      step: 0,
      hp: racer.hp,
      flags: racer.flags,
      tag,
      name,
    };
    this.cars.set(racer.id, car);
    return car;
  }

  /** The look follows the model and how battered the car is (its health). */
  private dress(car: RaceCarView, racer: Racer): void {
    const look = playerLook(racer.model);
    const step = damageStep(100 - racer.hp);
    if (look === car.look && step === car.step) return;
    car.look = look;
    car.step = step;
    car.body.geometry = car.xray.geometry = this.host.carGeometry(look, car.color, step);
  }

  private dropCar(id: number, car: RaceCarView): void {
    this.scene?.remove(car.group);
    car.tag?.remove();
    this.cars.delete(id);
    if (id === this.ownId) this.local = null;
  }

  private obstacles(): Iterable<CarPose> {
    this.obstacleList.length = 0;
    for (const [id, car] of this.cars)
      if (id !== this.ownId && (car.flags & RacerFlag.Down) === 0) this.obstacleList.push(car.pose);
    return this.obstacleList;
  }

  private boosted(spec: CarSpec, nitro: boolean): CarSpec {
    if (!nitro) return spec;
    return {
      ...spec,
      maxSpeed: spec.maxSpeed * (1 + raceRules.bonus.nitroSpeed),
      acceleration: spec.acceleration * (1 + raceRules.bonus.nitroAcceleration),
    };
  }

  private flown(shot: ShotView, now: number): { x: number; z: number } {
    const flight = (shotSpeed[shot.kind] ?? 0) * Math.min(0.2, Math.max(0, (now - shot.at) / 1000));
    return {
      x: shot.x + Math.sin(shot.heading) * flight,
      z: shot.z - Math.cos(shot.heading) * flight,
    };
  }

  private boom(x: number, y: number, z: number, scale: number, color?: number): void {
    this.particles?.explosion(x, y, z, scale);
    if (color !== undefined) this.particles?.debris(x, y + 0.5, z, [color, 0x3a3230, 0x6a5a50], 18);
    const own = this.ownPose;
    if (own && Math.hypot(own.x - x, own.z - z) < 14) this.shake(performance.now(), 4 * scale);
  }

  private shake(now: number, pixels: number): void {
    this.shakeFrom = now;
    this.shakePower = Math.min(7, Math.max(2, pixels));
  }

  private placeSun(): void {
    const sun = this.sun;
    if (!sun) return;
    const half = Math.ceil(this.host.view.viewSpan * 0.62 + 12);
    if (half !== this.shadowHalf) {
      this.shadowHalf = half;
      Object.assign(sun.shadow.camera, {
        left: -half,
        right: half,
        top: half,
        bottom: -half,
        near: 1,
        far: 400,
      });
      sun.shadow.camera.updateProjectionMatrix();
    }
    const texel = (this.shadowHalf * 2) / shadowMapSize;
    this.shadowFocus.copy(this.focus);
    const a = this.shadowFocus.dot(this.sunRight) / texel;
    const b = this.shadowFocus.dot(this.sunUp) / texel;
    this.shadowFocus.addScaledVector(this.sunRight, (Math.round(a) - a) * texel);
    this.shadowFocus.addScaledVector(this.sunUp, (Math.round(b) - b) * texel);
    sun.target.position.copy(this.shadowFocus);
    sun.position.copy(this.shadowFocus).addScaledVector(sunDirection, 150);
    sun.target.updateMatrixWorld();
  }

  /** Everything of the last race goes (the built world stays for the next). */
  private reset(): void {
    for (const [id, car] of this.cars) this.dropCar(id, car);
    for (const shot of this.shots.values()) this.scene?.remove(shot.mesh);
    for (const mine of this.mines.values()) this.scene?.remove(mine.mesh);
    this.shots.clear();
    this.mines.clear();
    this.particles?.clear();
    this.smoke?.clear();
    this.skids?.clear();
    this.playback.reset();
    this.local = null;
    this.frame = null;
    this.frameAt = -Infinity;
    this.self = null;
    this.results = null;
    this.ownFlags = 0;
    this.framed = false;
    this.bonusThere = [];
  }
}
