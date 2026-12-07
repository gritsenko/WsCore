import * as THREE from 'three';
import { CityPlayback } from '../city/CityPlayback';
import { jamEvent, jamGameReady, jamScore } from '../live/Jam';
import { LiveSocket, playerKey } from '../live/LiveSocket';
import type { MeshData } from '../voxel/Mesher';
import { PixelView, unitsPerPixel } from '../voxel/PixelView';
import { voxelGeometry, voxelMaterial } from '../voxel/VoxelMaterial';
import { DamageNumbers } from './hud/DamageNumbers';
import { Hud, ranked, type MinimapDot } from './hud/Hud';
import { hudUnit } from './hud/PixelArt';
import { Input } from './Input';
import { turnTowards } from './Motion';
import { PredictedMech } from './net/Prediction';
import { MechSnapshots, newPose, ShotTracks, type MechPose } from './net/Snapshots';
import {
  Button,
  Down,
  Flag,
  impactMech,
  impactShield,
  Phase,
  readData,
  readFrame,
  Watching,
  WeaponKind,
  writeChoose,
  writeHello,
  writeInput,
  type DataMessage,
  type Frame,
  type InputStep,
  type MechState,
  type RosterEntry,
} from './net/Wire';
import { Dome, ditherMaterial, KitViews, ShotViews } from './render/Effects';
import { MechRig } from './render/MechRig';
import { Particles } from './render/Particles';
import { arena, mechSpec, rules, type MechSpec } from './Rules';
import { buildArena, type ArenaMeshes } from './world/ArenaWorld';
import { paintOf } from './world/Materials';
import '@fontsource/tiny5/400.css';
import './mechs.css';

/** The server's step: inputs are sent one per step, numbered. */
const tickSeconds = 0.033;
/** Where the sun comes from: high, from the back left. */
const sunDirection = new THREE.Vector3(-0.45, 0.8, -0.2).normalize();
const shadowMapSize = 2048;
const kindStorageKey = 'wscore.mechs.kind';
const nameStorageKey = 'wscore.mechs.name';
/** The board the platform keeps (the jam's or ours, through the Jam SDK). */
const killsBoard = 'kills';
/** No welcome this long after picking: the server is not there, offer the training. */
const unreachableMs = 5000;

/**
 * The game server: `?server=` (tests), else the one the build was made for (`LIVE_SERVER`
 * at build time), else this machine's dev server or production.
 */
function liveServerUrl(query: URLSearchParams): string {
  const given = query.get('server');
  if (given) return given;
  if (__LIVE_SERVER__) return __LIVE_SERVER__;
  return import.meta.env.DEV
    ? `ws://${location.hostname || 'localhost'}:5000/live/voxel-mechs`
    : 'wss://tox.gritsenko.biz/live/voxel-mechs';
}

function storage(): Storage | null {
  try {
    return localStorage;
  } catch {
    return null;
  }
}

function readName(): string {
  try {
    const stored = localStorage.getItem(nameStorageKey)?.trim();
    if (stored) return stored.slice(0, 16);
  } catch {
    /* storage may be off */
  }
  return `Пилот-${1000 + Math.floor(Math.random() * 9000)}`;
}

function saveName(name: string): void {
  try {
    localStorage.setItem(nameStorageKey, name);
  } catch {
    /* storage may be off */
  }
}
const css = (color: number) => `#${color.toString(16).padStart(6, '0')}`;

const weaponSpeed = (kind: number): number =>
  rules.mechs.find(m => ['mg', 'plasma', 'rockets'].indexOf(m.weapon.kind) === kind)?.weapon
    .speed ?? 30;
const shotHeight = (kind: number): number =>
  kind === WeaponKind.Rockets ? 2.6 : kind === WeaponKind.Plasma ? 3.3 : 2.9;

interface MechView {
  id: number;
  rig: MechRig;
  kind: number;
  color: number;
  snapshots: MechSnapshots;
  pose: MechPose;
  y: number;
  state: MechState | null;
  tag: HTMLElement;
  bar: HTMLElement;
  label: HTMLElement;
  ring: THREE.Mesh;
  dome: Dome | null;
  fireTimer: number;
  burstLeft: number;
  burstTimer: number;
  barrel: number;
  smokeTimer: number;
  wasDead: boolean;
}

interface QueuedEffect {
  due: number;
  message: DataMessage;
}

function readKind(): number {
  try {
    const stored = Number(localStorage.getItem(kindStorageKey));
    return Number.isInteger(stored) && stored >= 0 && stored < rules.mechs.length ? stored : 1;
  } catch {
    return 1;
  }
}

function saveKind(kind: number): void {
  try {
    localStorage.setItem(kindStorageKey, String(kind));
  } catch {
    /* storage may be off */
  }
}

function start(status: HTMLElement, world: ArenaMeshes): void {
  const viewport = document.querySelector<HTMLElement>('#viewport')!;
  const tags = document.querySelector<HTMLElement>('#tags')!;
  // Closer than the city: mechs are the show.
  const view = new PixelView(viewport, 230);
  const canvas = view.renderer.domElement;
  canvas.tabIndex = 0;

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x5a3322);
  scene.add(new THREE.HemisphereLight(0xffe9cf, 0x8a5536, 1.5));
  const sun = new THREE.DirectionalLight(0xfff0d8, 2.8);
  sun.castShadow = true;
  sun.shadow.mapSize.set(shadowMapSize, shadowMapSize);
  sun.shadow.bias = -0.0004;
  sun.shadow.normalBias = 0.04;
  scene.add(sun, sun.target);
  const sunBasis = new THREE.Matrix4().lookAt(
    sunDirection,
    new THREE.Vector3(),
    new THREE.Vector3(0, 1, 0)
  );
  const sunRight = new THREE.Vector3().setFromMatrixColumn(sunBasis, 0);
  const sunUp = new THREE.Vector3().setFromMatrixColumn(sunBasis, 1);
  let shadowHalf = 0;

  const material = voxelMaterial();
  const addChunk = (chunk: MeshData) => {
    const mesh = new THREE.Mesh(voxelGeometry(chunk), material);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    scene.add(mesh);
  };
  for (const chunk of world.chunks) addChunk(chunk);

  const particles = new Particles(scene, world.groundTop);
  const shotViews = new ShotViews(scene, particles, shotHeight);
  const kits = new KitViews(scene, material, arena.kits, world.groundTop);
  const domeMaterial = ditherMaterial(0x7fe9ff);
  const domeRing = new THREE.MeshBasicMaterial({ color: 0x9ff3ff, side: THREE.DoubleSide });
  const ringMaterials = {
    own: new THREE.MeshBasicMaterial({ color: 0x6ee07a, side: THREE.DoubleSide }),
    enemy: new THREE.MeshBasicMaterial({ color: 0xff5a44, side: THREE.DoubleSide }),
  };
  // The auto-aim's target (touch): a yellow ring of corner marks under it.
  const reticle = new THREE.Group();
  {
    const mark = new THREE.MeshBasicMaterial({ color: 0xffd24a, side: THREE.DoubleSide });
    for (let k = 0; k < 4; k++) {
      const arc = new THREE.Mesh(
        new THREE.RingGeometry(1, 1.25, 6, 1, k * (Math.PI / 2) + 0.35, 0.85),
        mark
      );
      arc.rotation.x = -Math.PI / 2;
      reticle.add(arc);
    }
    reticle.visible = false;
    scene.add(reticle);
  }
  let autoTargetId = 0;

  const hud = new Hud();
  const numbers = new DamageNumbers(tags);
  /** The HUD unit in CSS pixels (`--u`): the HUD's pixels sit on the arena's. */
  let unit = 2;
  let unitKey = '';
  const updateUnit = () => {
    const dpr = window.devicePixelRatio || 1;
    const key = `${view.pixelScale}:${dpr}`;
    if (key === unitKey) return;
    unitKey = key;
    unit = hudUnit(view.pixelScale, dpr) / dpr;
    document.documentElement.style.setProperty('--u', `${unit}px`);
  };
  updateUnit();
  const input = new Input(canvas, document.querySelector('#ability')!);
  const query = new URLSearchParams(location.search);
  // `?solo`: the training walk with dummies, no server (also «Тренировка» when it is unreachable).
  const solo = query.has('solo');
  let socket: LiveSocket | null = null;
  let joinedAt = -Infinity;
  renderPreviews(view.renderer, hud.previews);

  const playback = new CityPlayback();
  const tracks = new ShotTracks();
  const predictor = new PredictedMech();
  const views = new Map<number, MechView>();
  const roster = new Map<number, RosterEntry>();
  const effects: QueuedEffect[] = [];
  const sent: InputStep[] = [];
  let ownId = 0;
  let watching = Watching.None;
  let joined = false;
  let welcomed = false;
  let lastFrameAt = -Infinity;
  let phase = Phase.Playing;
  let phaseLeft = rules.matchSeconds;
  let phaseAt = performance.now();
  let kitMask = (1 << arena.kits.length) - 1;
  let resultsOpen = false;
  let aim = 0;
  let ownLegs = 0;
  let ownTorso = 0;
  let accumulator = 0;
  let shakeFrom = -Infinity;
  let shakePower = 0;
  let soloShot = 60000;

  const send = (bytes: Uint8Array) => socket?.send(bytes);

  /** The game's own socket to the server (made on the first pick: the callsign goes with it). */
  function connect(name: string): void {
    socket = new LiveSocket({
      url: liveServerUrl(query),
      key: playerKey(storage()),
      name,
      // Hello on every (re)connect: the server gives the mech back while it is held.
      onOpen: () => send(writeHello(hud.selected)),
      onFrame: bytes => {
        const frame = readFrame(bytes);
        if (frame) onFrame(frame, performance.now());
      },
      onData: bytes => {
        const message = readData(bytes);
        if (message) onData(message, performance.now());
      },
    });
  }

  const shake = (now: number, pixels: number) => {
    shakeFrom = now;
    shakePower = Math.max(shakePower * Math.max(0, 1 - (now - shakeFrom) / 300), pixels);
  };

  // ---- mech views ---------------------------------------------------------------------------

  function makeView(id: number, kind: number, color: number): MechView {
    const rig = new MechRig(kind, color);
    scene.add(rig.group);
    const radius = mechSpec(kind).radius;
    const ring = new THREE.Mesh(
      new THREE.RingGeometry(radius * 0.95, radius * 0.95 + 0.25, 32),
      id === ownId ? ringMaterials.own : ringMaterials.enemy
    );
    ring.rotation.x = -Math.PI / 2;
    scene.add(ring);
    const tag = document.createElement('div');
    tag.className = 'tag';
    const label = document.createElement('span');
    const bar = document.createElement('div');
    bar.className = 'bar';
    const fill = document.createElement('i');
    bar.appendChild(fill);
    tag.append(label, bar);
    tags.appendChild(tag);
    const spec = mechSpec(kind);
    return {
      id,
      rig,
      kind,
      color,
      snapshots: new MechSnapshots(),
      pose: newPose(),
      y: world.groundTop(0, 0),
      state: null,
      tag,
      bar: fill,
      label,
      ring,
      dome:
        spec.ability.kind === 'shield'
          ? new Dome(spec.ability.power, domeMaterial, domeRing)
          : null,
      fireTimer: 0,
      burstLeft: 0,
      burstTimer: 0,
      barrel: 0,
      smokeTimer: 0,
      wasDead: false,
    };
  }

  function dropView(v: MechView): void {
    v.rig.dispose();
    v.ring.removeFromParent();
    v.dome?.group.removeFromParent();
    v.tag.remove();
  }

  /** The view of a mech, rebuilt when its kind or paint changed. */
  function viewOf(id: number, kind: number): MechView {
    const color = roster.get(id)?.color ?? 0;
    let v = views.get(id);
    if (v && (v.kind !== kind || v.color !== color)) {
      const { snapshots, pose, y } = v;
      dropView(v);
      v = { ...makeView(id, kind, color), snapshots, pose, y };
      views.set(id, v);
    }
    if (!v) {
      v = makeView(id, kind, color);
      views.set(id, v);
    }
    if (v.dome && !v.dome.group.parent) scene.add(v.dome.group);
    return v;
  }

  const canAct = (state: MechState | null) =>
    phase === Phase.Playing && state !== null && (state.flags & Flag.Dead) === 0;

  // ---- messages from the server -------------------------------------------------------------

  function onFrame(frame: Frame, now: number): void {
    if (!playback.observe(frame.serverTimeMs, now)) return;
    lastFrameAt = now;
    phase = frame.phase;
    phaseLeft = frame.phaseLeft;
    phaseAt = now;
    kitMask = frame.kits;
    const seen = new Set<number>();
    for (const m of frame.mechs) {
      seen.add(m.id);
      const v = viewOf(m.id, m.kind);
      v.state = m;
      v.snapshots.push(frame.serverTimeMs, m);
      if (m.id === ownId) {
        const respawned = predictor.ready && (m.flags & Flag.Dead) === 0 && v.wasDead;
        if (respawned || predictor.kind !== m.kind) predictor.reset();
        predictor.reconcile(m, canAct(m), tickSeconds);
        if (respawned || !predictor.ready) ownTorso = ownLegs = aim = m.torso;
      }
    }
    for (const [id, v] of views) {
      if (seen.has(id)) continue;
      dropView(v);
      views.delete(id);
    }
    tracks.update(frame.serverTimeMs, frame.shots, weaponSpeed);
    tracks.prune(frame.serverTimeMs);
    if (phase === Phase.Playing && resultsOpen) {
      resultsOpen = false;
      hud.showResults(null, ownId);
    }
  }

  function onData(message: DataMessage, now: number): void {
    switch (message.type) {
      case Down.Welcome:
        welcomed = true;
        if (ownId !== message.mechId) {
          // The own mech's ring and tag are drawn differently: rebuild its view.
          const old = views.get(ownId) ?? views.get(message.mechId);
          if (old) {
            dropView(old);
            views.delete(old.id);
          }
          predictor.reset();
        }
        ownId = message.mechId;
        watching = message.watching;
        break;
      case Down.Roster:
        roster.clear();
        for (const entry of message.mechs) roster.set(entry.id, entry);
        break;
      case Down.MatchEnd: {
        resultsOpen = true;
        hud.showResults([...roster.values()], ownId, message.resultsSeconds);
        // The platform's board (the roster with the final scores came just before).
        const mine = roster.get(ownId);
        if (mine && watching === Watching.None) {
          jamEvent('match_end', { kills: mine.kills, deaths: mine.deaths });
          if (mine.kills > 0) void jamScore(killsBoard, mine.kills);
        }
        break;
      }
      case Down.MatchStart:
        resultsOpen = false;
        hud.showResults(null, ownId);
        tracks.clear();
        shotViews.clear();
        numbers.clear();
        break;
      case Down.Effects:
        // Shown when the mechs they belong to are: as far in the past as the playback.
        effects.push({ due: now + playbackDelay(), message });
        break;
    }
  }

  const playbackDelay = () => {
    const server = playback.serverNow(performance.now());
    const render = playback.renderTime(performance.now());
    return Number.isFinite(server - render) ? Math.max(0, Math.min(300, server - render)) : 100;
  };

  function showEffects(message: Extract<DataMessage, { type: Down.Effects }>, now: number): void {
    for (const impact of message.impacts) {
      const y = world.groundTop(impact.x, impact.z);
      if (impact.kind === WeaponKind.Mg) particles.sparks(impact.x, y + 2.6, impact.z, 4);
      else if (impact.kind === WeaponKind.Plasma)
        particles.burst(impact.x, y + 3, impact.z, 0x6fe8ff, 10);
      else if (impact.kind === WeaponKind.Rockets) {
        particles.explosion(impact.x, y + 1.2, impact.z, 0.75);
      } else if (impact.kind === impactShield)
        particles.burst(impact.x, y + 2.5, impact.z, 0x9ff3ff, 6);
      else if (impact.kind === impactMech) {
        particles.explosion(impact.x, y + 1.5, impact.z, 1.6);
        particles.debris(impact.x, y + 1, impact.z, [0x2e3238, 0x4a4f57, 0x8f5232, 0xf0b43c], 22);
        // The camera shakes only for this: a mech blowing up close by (motion sickness otherwise).
        nearShake(now, impact.x, impact.z, 4);
      }
    }
    for (const hit of message.hits) {
      const v = views.get(hit.victim);
      if (!v) continue;
      // Every hit mech flashes and is knocked away from where the hit came from.
      const from = hitSource(hit, message.impacts, v);
      v.rig.hit(v.pose.x - from.x, v.pose.z - from.z, Math.min(0.3, 0.05 + hit.damage / 200));
      const mine = hit.attacker === ownId;
      const taken = hit.victim === ownId;
      if (!mine && !taken) continue;
      numbers.add(
        hit.victim,
        mine ? 'mine' : 'taken',
        hit.damage,
        v.pose.x,
        // Above the name tag, never over it.
        v.y + v.rig.design.tagHeight + 0.9,
        v.pose.z,
        now
      );
      if (taken) hud.hurt();
    }
    for (const kill of message.kills)
      hud.feed(roster.get(kill.killer), roster.get(kill.victim), ownId);
    for (const id of message.pickups) {
      const v = views.get(id);
      if (!v) continue;
      for (let i = 0; i < 14; i++)
        particles.emit({
          x: v.pose.x + particles.spread() * 1.2,
          y: v.y + 0.5 + particles.random() * 2,
          z: v.pose.z + particles.spread() * 1.2,
          vy: 2 + particles.random() * 2,
          life: 0.8,
          size: 0.25,
          endSize: 0.125,
          color: 0x9dffb0,
          endColor: 0x3fae5a,
        });
    }
  }

  const point = new THREE.Vector3();
  const screen = { x: 0, y: 0 };

  function nearShake(now: number, x: number, z: number, pixels: number): void {
    const own = views.get(ownId);
    if (!own) return;
    const d = Math.hypot(x - own.pose.x, z - own.pose.z);
    if (d < 14) shake(now, pixels * (1 - d / 14));
  }

  /**
   * Where a hit came from: a shot's hit point is on the mech's edge; a blast's is the mech's
   * centre, so the nearest explosion of the same moment is used, else the attacker.
   */
  function hitSource(
    hit: { attacker: number; x: number; z: number },
    impacts: readonly { kind: number; x: number; z: number }[],
    v: MechView
  ): { x: number; z: number } {
    if (Math.hypot(hit.x - v.pose.x, hit.z - v.pose.z) > 0.6) return hit;
    let best: { x: number; z: number } | null = null;
    let bestD = 6;
    for (const impact of impacts) {
      if (impact.kind !== WeaponKind.Rockets) continue;
      const d = Math.hypot(impact.x - v.pose.x, impact.z - v.pose.z);
      if (d < bestD) {
        bestD = d;
        best = impact;
      }
    }
    if (best) return best;
    const attacker = views.get(hit.attacker);
    return attacker ? attacker.pose : v.pose;
  }

  // ---- picking a mech -----------------------------------------------------------------------

  hud.select(readKind());
  hud.onPick = kind => {
    saveKind(kind);
    if (solo) {
      soloKind(kind);
      hud.showPicker(null);
      return;
    }
    if (!joined) {
      joined = true;
      joinedAt = performance.now();
      const name = hud.callsign || readName();
      saveName(name);
      hud.showCallsign(null);
      hud.showPicker(null);
      connect(name);
    } else {
      send(writeChoose(kind));
    }
  };
  if (!solo) {
    hud.showPicker(
      'Выберите меха',
      'Все против всех · 5 минут · боты добавляются, пока людей мало'
    );
    hud.showCallsign(readName());
  }
  hud.onTraining = () => {
    socket?.close();
    query.set('solo', '1');
    location.replace(`${location.pathname}?${query}${location.hash}`);
  };
  // The picker is up (or the training walk): the platform's loading screen may go.
  jamGameReady();

  // ---- the training walk (?solo: no server) ------------------------------------------------------

  const soloDummies = [
    { id: 2, kind: 0, color: 3, cx: -8, cz: -20, r: 5, speed: 0.9 },
    { id: 3, kind: 1, color: 1, cx: 8, cz: -14, r: 4, speed: -0.7 },
    { id: 4, kind: 2, color: 5, cx: 22, cz: -30, r: 4, speed: 0.5 },
  ];
  function soloKind(kind: number): void {
    const v = views.get(ownId);
    if (v) {
      dropView(v);
      views.delete(ownId);
    }
    predictor.kind = kind;
    roster.set(1, {
      id: 1,
      kind,
      color: 0,
      bot: false,
      kills: 0,
      deaths: 0,
      damage: 0,
      name: 'Вы',
    });
  }
  if (solo) {
    ownId = 1;
    welcomed = joined = true;
    const kind = Number(query.get('mech') ?? readKind());
    predictor.kind = Math.max(0, Math.min(rules.mechs.length - 1, kind | 0));
    predictor.body.x = 0;
    predictor.body.z = -38;
    predictor.ready = true;
    hud.select(predictor.kind);
    soloKind(predictor.kind);
    for (const d of soloDummies)
      roster.set(d.id, {
        id: d.id,
        kind: d.kind,
        color: d.color,
        bot: true,
        kills: 0,
        deaths: 0,
        damage: 0,
        name: mechSpec(d.kind).name,
      });
    status.textContent = '';
  }

  function soloFrame(now: number): void {
    const own = viewOf(ownId, predictor.kind);
    own.state = soloState(own.state, ownId, predictor.kind, predictor.body.x, predictor.body.z);
    own.state.abilityTime = predictor.body.abilityTime;
    own.state.abilityCooldown = predictor.body.abilityCooldown;
    own.state.flags = predictor.body.abilityTime > 0 ? Flag.Ability : 0;
    for (const d of soloDummies) {
      const t = (now / 1000) * d.speed;
      const v = viewOf(d.id, d.kind);
      const x = d.cx + Math.cos(t) * d.r;
      const z = d.cz + Math.sin(t) * d.r;
      v.state = soloState(v.state, d.id, d.kind, x, z);
      const vx = -Math.sin(t) * d.r * d.speed;
      const vz = Math.cos(t) * d.r * d.speed;
      v.state.vx = vx;
      v.state.vz = vz;
      v.state.legs = Math.atan2(vx, -vz);
      v.state.torso = Math.atan2(predictor.body.x - x, -(predictor.body.z - z));
      v.snapshots.push(now, v.state);
    }
  }

  function soloState(
    state: MechState | null,
    id: number,
    kind: number,
    x: number,
    z: number
  ): MechState {
    const s = state ?? {
      id,
      kind,
      flags: 0,
      x,
      z,
      vx: 0,
      vz: 0,
      legs: 0,
      torso: 0,
      hp: mechSpec(kind).hp,
      ack: 0,
      abilityTime: 0,
      abilityCooldown: 0,
      respawnIn: 0,
    };
    s.kind = kind;
    s.x = x;
    s.z = z;
    return s;
  }

  /** A solo shot: flies to its range or the first obstacle, then shows its impact. */
  function soloShoot(spec: MechSpec, from: THREE.Vector3, angle: number, now: number): void {
    const kind = ['mg', 'plasma', 'rockets'].indexOf(spec.weapon.kind);
    const a = angle + ((Math.random() * 2 - 1) * spec.weapon.spread * Math.PI) / 180;
    let reach = spec.weapon.range;
    let victim: MechView | null = null;
    for (let d = 0.5; d < spec.weapon.range; d += 0.25) {
      const x = from.x + Math.sin(a) * d;
      const z = from.z - Math.cos(a) * d;
      // The dummies can be hit (to see the hit feedback without a server).
      for (const dummy of soloDummies) {
        const v = views.get(dummy.id);
        if (v && Math.hypot(x - v.pose.x, z - v.pose.z) < mechSpec(v.kind).radius) victim = v;
      }
      const hit =
        victim !== null ||
        Math.abs(x) > arena.limit ||
        Math.abs(z) > arena.limit ||
        arena.obstacles.some(
          o => Math.abs(x - o.x) < o.width / 2 && Math.abs(z - o.z) < o.depth / 2
        );
      if (hit) {
        reach = d;
        break;
      }
    }
    const id = soloShot++;
    const life = (reach / spec.weapon.speed) * 1000;
    tracks.tracks.set(id, {
      id,
      kind,
      x: from.x,
      z: from.z,
      time: now,
      angle: a,
      speed: spec.weapon.speed,
      lastSeen: now + life - 70,
    });
    const x = from.x + Math.sin(a) * reach;
    const z = from.z - Math.cos(a) * reach;
    effects.push({
      due: now + life,
      message: {
        type: Down.Effects,
        hits: victim
          ? [{ attacker: ownId, victim: victim.id, damage: spec.weapon.damage, x, z }]
          : [],
        impacts: [{ kind, x, z }],
        kills: [],
        pickups: [],
      },
    });
  }

  // ---- input --------------------------------------------------------------------------------

  /** One input step: predicted now, sent with the two before it (a lost message costs nothing). */
  function inputStep(controls: ReturnType<Input['read']>): void {
    const own = views.get(ownId);
    const state = own?.state ?? null;
    const acting = solo ? !hud.pickerOpen : canAct(state);
    if (controls.aim !== null) aim = controls.aim;
    const step = predictor.step(
      controls.moveX,
      controls.moveZ,
      controls.ability,
      acting,
      tickSeconds
    );
    if (solo || ownId === 0 || !joined) return;
    sent.push({
      seq: step.seq,
      moveX: controls.moveX * 127,
      moveZ: controls.moveZ * 127,
      aim,
      buttons: (controls.fire ? Button.Fire : 0) | (controls.ability ? Button.Ability : 0),
    });
    if (sent.length > 3) sent.shift();
    send(writeInput(sent));
  }

  // ---- the frame ----------------------------------------------------------------------------

  const focus = new THREE.Vector3(0, 0, -30);
  const shaken = new THREE.Vector3();
  const lead = new THREE.Vector3();
  const goal = new THREE.Vector3();
  const shadowFocus = new THREE.Vector3();
  const muzzle = new THREE.Vector3();
  let previousFrame = performance.now();
  let frames = 0;
  let lastSolo = -Infinity;

  function draw(now: number): void {
    const seconds = Math.min(0.1, Math.max(0, (now - previousFrame) / 1000));
    previousFrame = now;
    frames++;

    if (solo && now - lastSolo >= 66) {
      lastSolo = now;
      soloFrame(now);
    }

    const own = views.get(ownId);
    const ownState = own?.state ?? null;
    const ownSpec = mechSpec(ownState?.kind ?? predictor.kind);
    const controls = input.read(view, predictor.x, own?.y ?? 0, predictor.z);
    // Touch: the torso turns to the nearest enemy in sight and range (the fire button fires at it).
    const target = controls.autoAim && own && ownState ? autoTarget(ownSpec) : null;
    autoTargetId = target?.id ?? 0;
    if (target)
      controls.aim = Math.atan2(target.pose.x - predictor.x, -(target.pose.z - predictor.z));
    reticle.visible = target !== null;
    if (target) {
      const radius = mechSpec(target.kind).radius + 0.35;
      reticle.scale.setScalar(radius * (1 + Math.sin(now / 120) * 0.04));
      reticle.position.set(
        target.rig.group.position.x,
        target.y + 0.09,
        target.rig.group.position.z
      );
    }
    accumulator = Math.min(0.25, accumulator + seconds);
    while (accumulator >= tickSeconds) {
      accumulator -= tickSeconds;
      inputStep(controls);
    }
    predictor.fade(seconds);

    const renderTime = solo ? now : playback.renderTime(now);
    for (const [id, v] of views) {
      const dead = v.state ? (v.state.flags & Flag.Dead) !== 0 : false;
      if (id === ownId && predictor.ready) {
        const spec = mechSpec(v.kind);
        const speed = Math.hypot(predictor.body.vx, predictor.body.vz);
        if (speed > 0.5)
          ownLegs = turnTowards(
            ownLegs,
            Math.atan2(predictor.body.vx, -predictor.body.vz),
            ((spec.legTurn * Math.PI) / 180) * seconds
          );
        ownTorso = turnTowards(ownTorso, aim, ((spec.torsoTurn * Math.PI) / 180) * seconds);
        Object.assign(v.pose, {
          x: predictor.x,
          z: predictor.z,
          vx: predictor.body.vx,
          vz: predictor.body.vz,
          legs: ownLegs,
          torso: ownTorso,
        });
      } else if (!v.snapshots.empty) {
        v.snapshots.sample(renderTime, v.pose);
      }
      const ground = world.groundTop(v.pose.x, v.pose.z);
      v.y += (ground - v.y) * Math.min(1, seconds * 14);

      v.rig.pose({ ...v.pose, y: v.y, dead }, seconds);
      v.rig.group.position.set(v.pose.x, v.y, v.pose.z);
      view.snap(v.rig.group.position);
      const protectedNow = v.state ? (v.state.flags & Flag.Protected) !== 0 : false;
      v.rig.group.visible = !protectedNow || Math.floor(now / 90) % 2 === 0;
      v.ring.visible = !dead;
      v.ring.position.set(v.rig.group.position.x, v.y + 0.07, v.rig.group.position.z);

      const flags = v.state?.flags ?? 0;
      const active = (flags & Flag.Ability) !== 0 && !dead;
      const ability = mechSpec(v.kind).ability.kind;
      if (v.dome) {
        v.dome.group.position.copy(v.rig.group.position);
        v.dome.show(active && ability === 'shield', seconds);
      }
      if (active && ability === 'repair' && particles.random() < seconds * 30)
        particles.emit({
          x: v.pose.x + particles.spread() * 1.6,
          y: v.y + 0.3,
          z: v.pose.z + particles.spread() * 1.6,
          vy: 2.5,
          life: 0.7,
          size: 0.25,
          endSize: 0.125,
          color: 0x9dffb0,
          endColor: 0x3fae5a,
        });
      if (active && ability === 'dash')
        particles.emit({
          x: v.pose.x + particles.spread() * 0.5,
          y: v.y + 1 + particles.random() * 1.5,
          z: v.pose.z + particles.spread() * 0.5,
          life: 0.25,
          size: 0.375,
          endSize: 0.125,
          color: paintOf(v.color),
          endColor: 0xfff3c0,
        });
      if (dead) {
        v.smokeTimer -= seconds;
        if (v.smokeTimer <= 0) {
          v.smokeTimer = 0.12;
          particles.smoke(v.pose.x, v.y + 0.8, v.pose.z, true);
        }
      }
      v.wasDead = dead;

      // Muzzle flashes: the own mech from its own trigger at once, the others from their frames.
      const spec = mechSpec(v.kind);
      const firing =
        id === ownId
          ? controls.fire && (solo ? !hud.pickerOpen : canAct(v.state))
          : (flags & Flag.Firing) !== 0 && !dead;
      fireCosmetics(v, spec, firing, seconds, now);
    }

    // Shots in flight, kits, particles.
    shotViews.update(renderTime, tracks, seconds, view);
    kits.update(solo ? (1 << arena.kits.length) - 1 : kitMask, seconds, view);
    while (effects.length > 0 && effects[0].due <= now) {
      const { message } = effects.shift()!;
      if (message.type === Down.Effects) showEffects(message, now);
    }
    if (solo) effects.sort((a, b) => a.due - b.due);
    particles.update(seconds, view);

    // The camera: on the own mech (pixel-snapped, so it never shimmers), a little towards the aim.
    const followed =
      own ?? (ranked([...roster.values()])[0] && views.get(ranked([...roster.values()])[0].id));
    if (followed) {
      goal.set(Math.sin(aim) * 2.5, 0, -Math.cos(aim) * 2.5);
      if (!own) goal.set(0, 0, 0);
      lead.lerp(goal, 1 - Math.exp(-seconds * 3));
      view.snap(focus.set(followed.pose.x, followed.y, followed.pose.z)).add(lead);
      const reach = arena.half - 10;
      focus.x = THREE.MathUtils.clamp(focus.x, -reach, reach);
      focus.z = THREE.MathUtils.clamp(focus.z, -reach, reach);
    }
    shaken.copy(focus);
    const shakeLeft = 1 - (now - shakeFrom) / 300;
    if (shakeLeft > 0) {
      const kick = () => Math.round((Math.random() * 2 - 1) * shakePower * shakeLeft);
      shaken.addScaledVector(view.right, kick() * unitsPerPixel);
      shaken.addScaledVector(view.up, kick() * unitsPerPixel);
    }

    // The shadow box follows the view in whole shadow texels.
    const half = Math.ceil(view.viewSpan * 0.62 + 12);
    if (half !== shadowHalf) {
      shadowHalf = half;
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
    const texel = (shadowHalf * 2) / shadowMapSize;
    shadowFocus.copy(focus);
    const a = shadowFocus.dot(sunRight) / texel;
    const b = shadowFocus.dot(sunUp) / texel;
    shadowFocus.addScaledVector(sunRight, (Math.round(a) - a) * texel);
    shadowFocus.addScaledVector(sunUp, (Math.round(b) - b) * texel);
    sun.target.position.copy(shadowFocus);
    sun.position.copy(shadowFocus).addScaledVector(sunDirection, 150);
    sun.target.updateMatrixWorld();

    view.render(scene, shaken);
    updateUnit();
    numbers.update(now, unit, (x, y, z) => view.toScreen(point.set(x, y, z), screen));

    // Tags over the mechs.
    for (const [id, v] of views) {
      const entry = roster.get(id);
      const dead = v.state ? (v.state.flags & Flag.Dead) !== 0 : false;
      v.tag.hidden = dead;
      if (dead) continue;
      point.set(v.pose.x, v.y + v.rig.design.tagHeight, v.pose.z);
      view.toScreen(point, screen);
      v.tag.style.transform = `translate(${Math.round(screen.x / unit) * unit}px, ${Math.round(screen.y / unit) * unit}px)`;
      const name = entry?.name ?? '';
      if (v.label.textContent !== name) v.label.textContent = name;
      const hp = v.state?.hp ?? mechSpec(v.kind).hp;
      v.bar.style.width = `${Math.max(0, Math.min(100, (hp / mechSpec(v.kind).hp) * 100))}%`;
      const className = `tag${id === ownId ? ' own' : ''}${entry?.bot ? ' bot' : ''}${
        v.state && v.state.flags & Flag.Protected ? ' protected' : ''
      }`;
      if (v.tag.className !== className) v.tag.className = className;
      if (id !== ownId && entry) v.label.style.color = css(paintOf(entry.color));
    }

    // The HUD.
    const left = phaseLeft - (solo ? 0 : (now - phaseAt) / 1000);
    hud.setClock(phase, solo ? rules.matchSeconds : left);
    const entries = [...roster.values()];
    hud.setLeaders(entries, ownId);
    const ownEntry = roster.get(ownId);
    const alive = ownState !== null && (ownState.flags & Flag.Dead) === 0;
    hud.setMe(
      own && ownState ? ownSpec : null,
      ownState?.hp ?? 0,
      ownEntry?.name ?? '',
      alive || solo
    );
    if (own && ownState) {
      hud.setAbility(ownSpec, predictor.body.abilityCooldown, predictor.body.abilityTime > 0);
      hud.setWeapon(ownSpec.weapon.kind);
    }
    if (resultsOpen) hud.showResults(entries, ownId, left);
    hud.showScores(controls.scores && !resultsOpen ? entries : null, ownId);

    if (!solo) {
      const online = now - lastFrameAt < 2000;
      const unreachable = joined && !welcomed && now - joinedAt > unreachableMs;
      let message = '';
      if (!joined) message = '';
      else if (!online) message = 'Подключаемся к арене…';
      else if (watching === Watching.OtherTab)
        message = 'Вы уже в бою в другой вкладке — здесь только просмотр';
      else if (watching === Watching.Full) message = 'Арена заполнена — ждём свободное место…';
      hud.setStatus(message);
      // While waiting to come back: the picker, to change the mech, with the countdown.
      const waiting = joined && welcomed && ownState !== null && !alive && phase === Phase.Playing;
      hud.showTraining(unreachable);
      if (unreachable)
        hud.showPicker(
          'Сервер недоступен',
          'Пробуем подключиться снова… Пока можно потренироваться'
        );
      else if (waiting)
        hud.showPicker(
          'Мех уничтожен',
          `Возвращение через ${Math.max(0, Math.ceil(ownState.respawnIn))} с · можно выбрать другого меха`
        );
      else if (joined && hud.pickerOpen) hud.showPicker(null);
    }

    if (frames % 4 === 0) {
      const dots: MinimapDot[] = [];
      for (const [id, v] of views) {
        if (v.state && v.state.flags & Flag.Dead) continue;
        dots.push({
          x: v.pose.x,
          z: v.pose.z,
          color: id === ownId ? '#6ee07a' : css(paintOf(v.color)),
          own: id === ownId,
        });
      }
      hud.drawMinimap(dots, solo ? (1 << arena.kits.length) - 1 : kitMask);
    }
    requestAnimationFrame(draw);
  }

  /** True if nothing tall stands between two points (the slab test on the arena's boxes). */
  function clearLine(x0: number, z0: number, x1: number, z1: number): boolean {
    const dx = x1 - x0;
    const dz = z1 - z0;
    for (const o of arena.obstacles) {
      let enter = 0;
      let exit = 1;
      const slab = (start: number, delta: number, min: number, max: number) => {
        if (Math.abs(delta) < 1e-9) return start >= min && start <= max;
        let t0 = (min - start) / delta;
        let t1 = (max - start) / delta;
        if (t0 > t1) [t0, t1] = [t1, t0];
        enter = Math.max(enter, t0);
        exit = Math.min(exit, t1);
        return enter <= exit;
      };
      if (
        slab(x0, dx, o.x - o.width / 2, o.x + o.width / 2) &&
        slab(z0, dz, o.z - o.depth / 2, o.z + o.depth / 2)
      )
        return false;
    }
    return true;
  }

  /**
   * The enemy the auto-aim picks: the nearest living one in sight within the weapon's reach,
   * keeping the current one unless another is clearly nearer (the torso does not flick).
   */
  function autoTarget(spec: MechSpec): MechView | null {
    const reach = spec.weapon.range * 1.05;
    let best: MechView | null = null;
    let bestScore = Infinity;
    for (const [id, v] of views) {
      if (id === ownId || !v.state || v.state.flags & (Flag.Dead | Flag.Protected)) continue;
      const d = Math.hypot(v.pose.x - predictor.x, v.pose.z - predictor.z);
      if (d > reach || !clearLine(predictor.x, predictor.z, v.pose.x, v.pose.z)) continue;
      const score = id === autoTargetId ? d * 0.75 : d;
      if (score < bestScore) {
        bestScore = score;
        best = v;
      }
    }
    return best;
  }

  /** Muzzle flashes and recoil, timed by the weapon (bursts for the rockets). */
  function fireCosmetics(
    v: MechView,
    spec: MechSpec,
    firing: boolean,
    seconds: number,
    now: number
  ): void {
    const weapon = spec.weapon;
    v.fireTimer = Math.max(0, v.fireTimer - seconds);
    if (v.burstLeft === 0 && firing && v.fireTimer <= 0) {
      v.fireTimer = weapon.interval;
      v.burstLeft = weapon.count;
      v.burstTimer = 0;
    }
    if (v.burstLeft === 0) return;
    v.burstTimer -= seconds;
    while (v.burstLeft > 0 && v.burstTimer <= 0) {
      v.burstLeft--;
      v.burstTimer += weapon.burstInterval > 0 ? weapon.burstInterval : 1;
      v.rig.fired();
      v.rig.muzzle(v.barrel++, muzzle);
      const color =
        weapon.kind === 'plasma' ? 0x9ff6ff : weapon.kind === 'rockets' ? 0xffb050 : 0xfff3a0;
      for (let i = 0; i < (weapon.kind === 'mg' ? 2 : 4); i++)
        particles.emit({
          x: muzzle.x,
          y: muzzle.y,
          z: muzzle.z,
          vx: particles.spread() * 1.5,
          vy: particles.spread() * 1.5,
          vz: particles.spread() * 1.5,
          life: 0.06 + particles.random() * 0.05,
          size: weapon.kind === 'mg' ? 0.25 : 0.375,
          endSize: 0.125,
          color: 0xffffff,
          endColor: color,
        });
      if (solo && v.id === ownId) soloShoot(spec, muzzle, ownTorso, now);
    }
  }

  requestAnimationFrame(draw);
  // Keep these referenced for tools that look for them (debugging in the console).
  Object.assign(window, {
    mechsDebug: { views, roster, predictor, tracks, own: () => ownId, live: () => socket },
  });
}

/** Draws each mech, standing, into its card on the picker. */
function renderPreviews(renderer: THREE.WebGLRenderer, canvases: HTMLCanvasElement[]): void {
  const width = 160;
  const height = 120;
  const target = new THREE.WebGLRenderTarget(width, height, { colorSpace: THREE.SRGBColorSpace });
  const scene = new THREE.Scene();
  scene.add(new THREE.HemisphereLight(0xffe9cf, 0x8a5536, 1.7));
  const sun = new THREE.DirectionalLight(0xfff0d8, 2.4);
  sun.position.copy(sunDirection);
  scene.add(sun);
  const camera = new THREE.OrthographicCamera(-3.4, 3.4, 2.55, -2.55, 0.1, 100);
  camera.position.set(6, 5, 6);
  camera.lookAt(0, 1.7, 0);
  const pixels = new Uint8Array(width * height * 4);
  for (const [kind, canvas] of canvases.entries()) {
    const rig = new MechRig(kind, kind === 0 ? 0 : kind === 1 ? 1 : 5);
    rig.pose({ x: 0, y: 0, z: 0, vx: 0, vz: 0, legs: -0.5, torso: -0.5, dead: false }, 0.016);
    scene.add(rig.group);
    renderer.setRenderTarget(target);
    renderer.setClearColor(0x000000, 0);
    renderer.clear();
    renderer.render(scene, camera);
    renderer.readRenderTargetPixels(target, 0, 0, width, height, pixels);
    renderer.setRenderTarget(null);
    scene.remove(rig.group);
    const image = new ImageData(width, height);
    for (let y = 0; y < height; y++)
      image.data.set(
        pixels.subarray((height - 1 - y) * width * 4, (height - y) * width * 4),
        y * width * 4
      );
    canvas.getContext('2d')?.putImageData(image, 0, 0);
  }
  renderer.setClearColor(0x000000, 1);
  target.dispose();
}

const status = document.querySelector<HTMLElement>('#status')!;
status.textContent = 'Строим арену…';
setTimeout(() => {
  try {
    start(status, buildArena());
  } catch (error) {
    status.textContent = 'Не удалось запустить 3D-графику';
    console.error(error);
  }
}, 30);
