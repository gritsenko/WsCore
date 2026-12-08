import * as THREE from 'three';
import {
  CargoKind,
  citySlug,
  CityNoticeKind,
  Down,
  DriveKey,
  raceFrameMessage,
  readData,
  readFrame,
  readRaceFrame,
  Watching,
  writeAction,
  writeHello,
  writeKeys,
  type CityAction,
  cityTipFlag,
  type CityCar,
  type CityNotice,
  type CityOrder,
  type CityProfile,
  type CityState,
} from './net/Wire';
import { jamEvent, jamGameReady, jamScore } from '../live/Jam';
import { LiveSocket, playerKey } from '../live/LiveSocket';
import { liveServerUrl } from '../live/Server';
import { CarSnapshots, CityPlayback, type CarPose } from './CityPlayback';
import {
  carRadius,
  carSpec,
  harmlessImpact,
  mapCollision,
  PredictedCar,
  velocity,
  type Collision,
} from './Driving';
import { nearest, ringArrow } from './hud/Arrow';
import { garageSpeed, inZone } from './hud/GarageRules';
import { cityUnit, installArt } from './hud/CityArt';
import { Hud } from './hud/Hud';
import { placeName } from './hud/Streets';
import { SkidMarks } from './render/SkidMarks';
import { Suspension } from './render/Suspension';
import { TouchDrive, type GroundAxes } from './TouchDrive';
import { Minimap, type MapDot } from './hud/Minimap';
import { TrafficViews, WalkerViews } from './render/Actors';
import { Markers } from './render/Markers';
import { PixelView, unitsPerPixel } from '../voxel/PixelView';
import { cameraAngle } from './Camera';
import { Smoke } from '../voxel/Smoke';
import { ghostMaterial, voxelGeometry, voxelMaterial, xrayMaterial } from '../voxel/VoxelMaterial';
import { SoloMock } from './SoloMock';
import { CarLook, carMesh, damageStep, playerLook } from './world/CarModel';
import type { MeshData } from '../voxel/Mesher';
import { markerColors, MarkerIcon } from './world/MarkerModel';
import { carPaint } from './world/Paint';
import { bay, buildCity, cityMap, garageZone, type CityMeshes } from './world/CityWorld';
import { RaceMode } from './race/RaceMode';
import { loadedSpec, RoadLab, speedZoom, zoomFactors } from './road/RoadLab';
import { RaceUi } from './race/RaceUi';
import { stadiumZone } from './race/Track';
import '@fontsource/tiny5/400.css';
import './city.css';
import './race/race.css';

const keyboard = new Map([
  ['KeyW', DriveKey.Forward],
  ['ArrowUp', DriveKey.Forward],
  ['KeyS', DriveKey.Reverse],
  ['ArrowDown', DriveKey.Reverse],
  ['KeyA', DriveKey.Left],
  ['ArrowLeft', DriveKey.Left],
  ['KeyD', DriveKey.Right],
  ['ArrowRight', DriveKey.Right],
  ['Space', DriveKey.Handbrake],
  // At the stadium: the gun, a rocket, a mine (the city ignores them).
  ['KeyJ', DriveKey.Gun],
  ['KeyK', DriveKey.Rocket],
  ['KeyL', DriveKey.Mine],
]);
/** The picture's short side in low-resolution pixels (fewer = closer, bigger pixels). */
const viewPixels = 280;

/**
 * Where the sun comes from: a low dusk sun from the back left, through smog, so shadows
 * fall long to the lower right — not so low that the towers drown the streets.
 */
const sunDirection = new THREE.Vector3(-0.5, 0.72, -0.2).normalize();
const shadowMapSize = 2048;
/** No snapshot for this long counts as a stalled link (the server drops keys after 400 ms). */
const stallMs = 400;
/** How long a crash shakes the camera, in ms. */
const shakeMs = 300;
/** No welcome this long after connecting: the server is not there, offer the test drive. */
const unreachableMs = 5000;
const nameStorageKey = 'wscore.city.name';
/** The board the platform keeps (the jam's or ours, through the Jam SDK). */
const earnedBoard = 'earned';
const css = (color: number) => `#${color.toString(16).padStart(6, '0')}`;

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
  return `Водитель-${1000 + Math.floor(Math.random() * 9000)}`;
}

function saveName(name: string): void {
  try {
    localStorage.setItem(nameStorageKey, name);
  } catch {
    /* storage may be off */
  }
}

/** Where the body rocks on its springs: this high over the wheels' bottom. */
const suspensionPivot = 0.6;

interface CarView {
  group: THREE.Group;
  /** Inside `group`: the body and its x-ray, tilted by the suspension. */
  chassis: THREE.Group;
  suspension: Suspension;
  body: THREE.Mesh;
  xray: THREE.Mesh;
  color: number;
  look: CarLook;
  step: 0 | 1 | 2;
  damage: number;
  tag: HTMLElement | null;
  name: string | null;
  snapshots: CarSnapshots;
  pose: CarPose;
  y: number;
}

function start(status: HTMLElement, world: CityMeshes, road: RoadLab | null): void {
  const main = document.querySelector<HTMLElement>('main')!;
  const viewport = document.querySelector<HTMLElement>('#viewport')!;
  const tags = document.querySelector<HTMLElement>('#tags')!;
  const raceTags = document.querySelector<HTMLElement>('#race-tags')!;
  const speed = document.querySelector<HTMLOutputElement>('#speed')!;
  const view = new PixelView(viewport, viewPixels, cameraAngle());
  // The grey-road experiment's zoom: fixed, or in steps by speed.
  let zoomStep = 0;
  if (road && road.zoom !== 'speed') view.setShortSide(Math.round(viewPixels * road.zoom), true);
  const canvas = view.renderer.domElement;
  canvas.tabIndex = 0;
  canvas.addEventListener('pointerdown', () => canvas.focus());

  const scene = new THREE.Scene();
  // Smoggy dusk, but readable: a warm hazy sky light, a warm ground bounce, a low sun.
  scene.background = new THREE.Color(0x4a3c38);
  scene.add(new THREE.HemisphereLight(0xe0d0c8, 0x5a4a44, 1.7));
  const sun = new THREE.DirectionalLight(0xffdcb8, 2.4);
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
  const occluderMaterial = voxelMaterial(true);
  const addChunk = (chunk: MeshData, chunkMaterial: THREE.Material) => {
    const mesh = new THREE.Mesh(voxelGeometry(chunk), chunkMaterial);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    scene.add(mesh);
  };
  if (road) scene.add(road.group);
  for (const chunk of world.chunks) addChunk(chunk, material);
  for (const chunk of world.occluders) addChunk(chunk, occluderMaterial);

  // One geometry per look × colour × damage step, built when first seen.
  const geometries = new Map<string, THREE.BufferGeometry>();
  const carGeometry = (look: CarLook, color: number, step: 0 | 1 | 2 = 0) => {
    const key = `${look}:${color}:${step}`;
    let geometry = geometries.get(key);
    if (!geometry) {
      geometry = voxelGeometry(carMesh(look, color, step));
      geometries.set(key, geometry);
    }
    return geometry;
  };
  const ownXray = xrayMaterial(0xffd45a);
  const otherXray = xrayMaterial(0xf4ead2);

  const traffic = new TrafficViews(scene, material, ghostMaterial(), carGeometry, world.groundTop);
  const walkers = new WalkerViews(scene, material, world.groundTop);
  const markers = new Markers(scene, tags, material, world.groundTop);
  const smoke = new Smoke(scene);

  const skids = new SkidMarks(scene, world.groundTop);
  // The stadium's races: a scene of their own in the same view.
  const race = new RaceMode({
    view,
    material,
    occluderMaterial,
    ownXray,
    otherXray,
    carGeometry,
    tags: raceTags,
  });

  const held = new Set<string>();
  const touch = new TouchDrive();
  const reset = () => {
    held.clear();
    touch.release();
  };
  window.addEventListener('keydown', event => {
    if (road && event.code === 'KeyR' && !event.repeat) restartRoad();
    if (!keyboard.has(event.code) || event.altKey || event.ctrlKey || event.metaKey) return;
    if (event.target instanceof HTMLInputElement) return; // typing the name
    event.preventDefault();
    held.add(event.code);
  });
  window.addEventListener('keyup', event => held.delete(event.code));
  window.addEventListener('blur', reset);
  document.addEventListener('visibilitychange', reset);
  const cars = new Map<number, CarView>();
  const playback = new CityPlayback();
  const query = new URLSearchParams(location.search);
  // `?solo`: the test drive without a server (also offered when the server is unreachable).
  const solo = query.has('solo') ? new SoloMock(query) : null;
  if (solo && road) solo.profile.orderId = 0;
  const networked = solo === null;
  const staticCollision = road
    ? road.collision
    : mapCollision(cityMap.limit, [...cityMap.buildings, ...cityMap.props]);
  let local: PredictedCar | null = null;
  let localId = -1;
  let lastSnapshot = -Infinity;
  let profile: CityProfile | null = null;
  let orders: readonly CityOrder[] = [];
  let shakeFrom = -Infinity;
  let shakePower = 0;

  // The game's own socket to the server (made once the driver's name is known).
  let socket: LiveSocket | null = null;
  let connectedAt = -Infinity;
  let welcomed = false;
  let ownCar = 0;
  let watching = Watching.None;
  let sentEarned = 0;
  const send = (bytes: Uint8Array) => socket?.send(bytes);
  const shake = (now: number, pixels: number) => {
    shakeFrom = now;
    shakePower = Math.min(7, Math.max(2, pixels));
  };
  /** The server's clock; the solo drive's clock is the page's. */
  const serverNow = (now: number) => {
    const time = networked ? playback.serverNow(now) : now;
    return Number.isFinite(time) ? time : now;
  };

  function onNotice(notice: CityNotice): void {
    const now = performance.now();
    if (notice.kind === CityNoticeKind.Delivered || notice.kind === CityNoticeKind.DeliveredLate)
      jamEvent('delivered', { kind: notice.arg & ~cityTipFlag, paid: notice.amount });
    else if (notice.kind === CityNoticeKind.Bought) jamEvent('car_bought', { car: notice.arg });
    else if (notice.kind === CityNoticeKind.RacePrize)
      jamEvent('race_finished', { place: notice.arg + 1, prize: notice.amount });
    hud.notice(notice, { tipped: (notice.arg & cityTipFlag) !== 0 });
    // A crash the prediction did not see (something only the server knew of) shakes now.
    if (
      (notice.kind === CityNoticeKind.Crash || notice.kind === CityNoticeKind.Wrecked) &&
      now - shakeFrom > 600
    )
      shake(now, 2 + notice.amount / 3);
  }

  function onProfile(next: CityProfile): void {
    profile = next;
    // The total earned goes to the platform's board (best kept there): on joining and after
    // every delivery — not from the test drive.
    if (networked && next.earned > sentEarned) {
      sentEarned = next.earned;
      void jamScore(earnedBoard, next.earned);
    }
    hud.setProfile(next);
    markers.setDestination(next.orderId ? { x: next.orderX, z: next.orderZ } : null);
  }

  const hud = new Hud(
    main,
    {
      act(action: CityAction, arg: number) {
        if (solo) {
          const notice = solo.act(action, arg, performance.now());
          // The test drive's tow: the car is back at the bay (the server moves it itself).
          if (notice.kind === CityNoticeKind.Evacuated && !road)
            local = new PredictedCar({
              x: (garageZone.minX + garageZone.maxX) / 2,
              z: (garageZone.minZ + garageZone.maxZ) / 2,
              heading: Math.PI / 2,
              speed: 0,
            });
          onNotice(notice);
          onProfile(solo.profile);
        } else {
          send(writeAction(action, arg));
        }
      },
      focusGame: () => canvas.focus(),
    },
    (x, z) => placeName(x, z, cityMap)
  );
  const raceUi = new RaceUi(main, {
    act: (action, arg) => send(writeAction(action, arg)),
    focusGame: () => canvas.focus(),
  });
  const minimap = new Minimap(document.querySelector<HTMLCanvasElement>('#minimap')!, {
    ...cityMap,
    garage: garageZone,
  });

  function addCar(id: number, color: number, look: CarLook, name: string | null): CarView {
    const group = new THREE.Group();
    const geometry = carGeometry(look, color);
    const xray = new THREE.Mesh(geometry, id === localId ? ownXray : otherXray);
    xray.renderOrder = 1;
    const body = new THREE.Mesh(geometry, material);
    body.renderOrder = 2;
    body.castShadow = true;
    body.receiveShadow = true;
    const chassis = new THREE.Group();
    chassis.position.y = suspensionPivot;
    xray.position.y = body.position.y = -suspensionPivot;
    chassis.add(xray, body);
    group.add(chassis);
    scene.add(group);
    let tag: HTMLElement | null = null;
    if (id !== localId) {
      tag = document.createElement('div');
      tag.className = 'tag';
      tag.textContent = name || 'Водитель';
      tags.appendChild(tag);
    }
    const car: CarView = {
      group,
      chassis,
      suspension: new Suspension(),
      body,
      xray,
      color,
      look,
      step: 0,
      damage: 0,
      tag,
      name,
      snapshots: new CarSnapshots(),
      pose: { x: 0, z: 0, heading: 0, speed: 0 },
      y: 0,
    };
    cars.set(id, car);
    return car;
  }

  /** Brings a car's look in line with its colour, model and damage. */
  function dress(car: CarView, color: number, model: number | undefined, damage = 0): void {
    const look = playerLook(model);
    const step = damageStep(damage);
    car.damage = damage;
    if (car.color === color && car.look === look && car.step === step) return;
    car.color = color;
    car.look = look;
    car.step = step;
    car.body.geometry = car.xray.geometry = carGeometry(look, color, step);
  }

  function drop(id: number, car: CarView): void {
    scene.remove(car.group);
    car.tag?.remove();
    cars.delete(id);
    if (id === localId) local = null;
  }

  /** What an order would pay with the car driven now. */
  const fare = (order: CityOrder) => {
    const spec = carSpec(cars.get(localId)?.look ?? profile?.selectedCar);
    return order.reward * (order.kind === CargoKind.Parcel ? spec.parcelRate : spec.passengerRate);
  };

  /** The rest of a frame: traffic, pedestrians, free orders. */
  function populate(time: number, state: Pick<CityState, 'traffic' | 'walkers' | 'orders'>): void {
    traffic.sync(time, state.traffic ?? []);
    walkers.sync(time, state.walkers ?? []);
    orders = state.orders ?? [];
    markers.syncOrders(orders, fare);
  }

  if (solo) {
    // `?solo`: a test drive without a server (SoloMock stands in for it).
    status.textContent = 'Тестовый заезд без сервера: заказы не оплачиваются';
    localId = 0;
    local = new PredictedCar(road?.start ?? solo.start);
    if (road) local.surfaceAt = road.surfaceAt;
    addCar(localId, carPaint(0, localId), CarLook.Taxi, null);
    onProfile(solo.profile);
  }

  /** The grey road again from the start (R). */
  function restartRoad(): void {
    if (!road || !solo) return;
    local = new PredictedCar(road.start);
    local.surfaceAt = road.surfaceAt;
    road.reset();
    skids.clear();
    framed = false;
  }

  function onState(state: CityState): void {
    const { cars: states, clientId, serverTimeMs } = state;
    const now = performance.now();
    const hasServerTime = typeof serverTimeMs === 'number' && Number.isFinite(serverTimeMs);
    if (localId !== clientId || now - lastSnapshot > 1000) {
      for (const [id, car] of cars) drop(id, car);
      traffic.clear();
      walkers.clear();
      smoke.clear();
      skids.clear();
      localId = clientId;
      playback.reset();
    }
    const time = hasServerTime ? serverTimeMs : now;
    if (!playback.observe(time, now)) return;
    lastSnapshot = now;
    const active = new Set(states.map(car => car.clientId));
    for (const [id, car] of cars) {
      if (!active.has(id)) drop(id, car);
    }

    for (const car of states) {
      const id = car.clientId;
      const own = id === localId;
      // Everyone, the driver included, sees a car in the paint the server gave it.
      const color = carPaint(car.color, id);
      const shown = cars.get(id) ?? addCar(id, color, playerLook(car.model), car.name);
      dress(shown, color, car.model, car.damage);
      if (shown.tag && shown.name !== car.name) {
        shown.name = car.name;
        shown.tag.textContent = car.name || 'Водитель';
      }
      if (own) {
        // The model and the damage the physics uses come with the frame, not the profile:
        // they change on the very tick the server's car changes.
        if (local) local.reconcile(car, hasServerTime ? serverTimeMs : undefined);
        else local = new PredictedCar(car);
      } else {
        shown.snapshots.push(time, car as CityCar);
      }
    }
    populate(time, state);
  }

  function connect(name: string): void {
    connectedAt = performance.now();
    socket = new LiveSocket({
      url: liveServerUrl(citySlug, query),
      key: playerKey(storage()),
      name,
      // Hello on every (re)connect: the server gives the car back while it is held.
      onOpen: () => send(writeHello()),
      onFrame: bytes => {
        if (bytes[0] === raceFrameMessage) {
          const frame = readRaceFrame(bytes);
          if (frame) race.onFrame(frame);
          return;
        }
        const state = readFrame(bytes, ownCar);
        if (state) onState(state);
      },
      onData: bytes => {
        const message = readData(bytes);
        if (!message) return;
        if (message.kind === Down.Welcome) {
          welcomed = true;
          ownCar = message.welcome.carId;
          race.ownId = ownCar;
          watching = message.welcome.watching;
          entry.hidden = true;
        } else if (message.kind === Down.Profile) onProfile(message.profile);
        else if (message.kind === Down.Notice) onNotice(message.notice);
        else if (message.kind === Down.RaceState) {
          race.onState(message.race);
          // Back from the stadium: the city's frames start again.
          if (!race.active) lastSnapshot = -Infinity;
        } else if (message.kind === Down.RaceSelf) race.onSelf(message.self);
        else if (message.kind === Down.RaceResults) race.onResults(message.results);
      },
    });
  }

  // The entry: the driver's name (remembered), then the city; also «the server is unreachable».
  // Not a <form>: the jam's sandboxed frame has no `allow-forms`, so a submission is blocked
  // before its `submit` event — the button's click and Enter in the field start the drive.
  const entry = document.querySelector<HTMLElement>('#entry')!;
  const entryTitle = entry.querySelector<HTMLElement>('h1')!;
  const entryText = entry.querySelector<HTMLElement>('p')!;
  const entryName = entry.querySelector<HTMLInputElement>('#entry-name')!;
  const entryGo = entry.querySelector<HTMLButtonElement>('#entry-go')!;
  const entrySolo = entry.querySelector<HTMLButtonElement>('#entry-solo')!;
  if (networked) {
    entryName.value = readName();
    entry.hidden = false;
    entryGo.focus();
    status.textContent = '';
    const go = () => {
      if (socket) return;
      const name = entryName.value.trim().slice(0, 16) || readName();
      saveName(name);
      entry.hidden = true;
      status.textContent = 'Подключаемся к городу…';
      connect(name);
      canvas.focus();
    };
    entryGo.addEventListener('click', go);
    entryName.addEventListener('keydown', event => {
      if (event.key !== 'Enter' || event.isComposing) return;
      event.preventDefault();
      go();
    });
    entrySolo.addEventListener('click', () => {
      socket?.close();
      query.set('solo', '1');
      location.replace(`${location.pathname}?${query}${location.hash}`);
    });
  }
  // The city is up (the entry or the test drive): the platform's loading screen may go.
  jamGameReady();

  /** How far ahead of their drawn (delayed) poses traffic cars are taken to be, in seconds. */
  let trafficAhead = 0;
  // Other cars, as the local car sees them: drivers where they are drawn right now, traffic
  // moved forward to about where the server has it.
  const collision: Collision = (x, z) => {
    let depth = staticCollision(x, z);
    for (const [id, { pose }] of cars) {
      if (id !== localId)
        depth = Math.max(depth, 2 * carRadius - Math.hypot(x - pose.x, z - pose.z));
    }
    return Math.max(depth, traffic.depth(x, z, trafficAhead));
  };

  const focus = new THREE.Vector3(bay(0).x, 0, bay(0).z);
  const shaken = new THREE.Vector3();
  const goal = new THREE.Vector3();
  const lead = new THREE.Vector3();
  const shadowFocus = new THREE.Vector3();
  const point = new THREE.Vector3();
  const screen = { x: 0, y: 0 };
  const from = { x: 0, y: 0 };
  const ground: GroundAxes = { rightX: 1, rightZ: 0, upX: 0, upZ: -1 };
  let lastSent = -Infinity;
  let previousKeys = 0;
  let previousFrame = performance.now();
  let framed = false;
  let frames = 0;
  let lastSolo = -Infinity;
  let garageWasOpen = false;
  const garageCentre = {
    x: (garageZone.minX + garageZone.maxX) / 2,
    z: (garageZone.minZ + garageZone.maxZ) / 2,
  };

  function updateRaceUi(now: number, atGate: boolean, carrying: boolean): void {
    raceUi.update({
      now,
      profile,
      atGate,
      carrying,
      state: race.active ? race.state : null,
      phaseLeft: race.phaseLeft(now),
      sinceStart: race.sinceStart(now),
      self: race.self,
      selfAge: race.selfAge(now),
      results: race.results,
      ownId: ownCar,
      finished: race.finished,
    });
  }

  function draw(now: number): void {
    const seconds = Math.min(0.1, Math.max(0, (now - previousFrame) / 1000));
    previousFrame = now;
    frames++;
    view.tick(seconds);
    let keys = 0;
    for (const code of held) keys |= keyboard.get(code) ?? 0;
    const ownPose = race.active ? race.ownPose : cars.get(localId)?.pose;
    if (!hud.garageOpen && !raceUi.covering) {
      // The touch stick shows a way on the screen: the car's keys follow from where it points.
      const rl = Math.hypot(view.right.x, view.right.z) || 1;
      const bl = Math.hypot(view.back.x, view.back.z) || 1;
      ground.rightX = view.right.x / rl;
      ground.rightZ = view.right.z / rl;
      ground.upX = -view.back.x / bl;
      ground.upZ = -view.back.z / bl;
      keys |= touch.keys(ground, ownPose?.heading ?? 0, ownPose?.speed ?? 0);
    }
    // A change goes at once (at most one message per 25 ms — the socket allows 60 a second),
    // and the keys are repeated every 100 ms: the server forgets them after 0.4 s of silence.
    if (ownCar !== 0 && socket?.open && now - lastSent >= (keys !== previousKeys ? 25 : 100)) {
      send(writeKeys(keys, race.racing));
      lastSent = now;
      previousKeys = keys;
    }

    if (race.active) {
      // At the stadium: its scene, its panels; the city waits.
      race.draw(now, seconds, keys);
      speed.value = String(Math.round(race.ownSpeed() * 3.6));
      updateRaceUi(now, false, false);
      if (raceUi.covering) touch.release();
      requestAnimationFrame(draw);
      return;
    }

    if (solo && now - lastSolo >= 66) {
      // The mock's world comes in "frames" too, so it is played back like the server's.
      lastSolo = now;
      const own = cars.get(localId);
      if (playback.observe(now, now))
        populate(
          now,
          road
            ? { traffic: road.traffic(now, own?.pose), walkers: [], orders: [] }
            : solo.frame(now)
        );
      const { selectedCar, damage } = solo.profile;
      if (own) dress(own, own.color, selectedCar, damage[selectedCar]);
      if (road) local?.setSpec(loadedSpec(carSpec(selectedCar), road.load), damage[selectedCar]);
      else local?.setCar(selectedCar, damage[selectedCar]);
    }

    const renderTime = playback.renderTime(now);
    const clock = serverNow(now);
    const delay = clock - renderTime;
    trafficAhead = Number.isFinite(delay) ? Math.min(0.5, Math.max(0, delay / 1000)) : 0;
    for (const [id, car] of cars) {
      if (id === localId && local) {
        // Snapshots stopped (a stalled link): our keys are not reaching the server either, and
        // it lets go of them after 0.4 s, so let go here too rather than drive on alone.
        road?.follow(car.pose.x, car.pose.z);
        local.advance(seconds, networked && now - lastSnapshot > stallMs ? 0 : keys, collision);
        local.pose(car.pose);
        // A crash is felt at once, from the prediction — the server's word comes later.
        const impact = local.takeImpact();
        if (impact >= harmlessImpact) {
          road?.hit(impact);
          shake(now, impact / 3);
          const notice = solo?.crash(impact);
          if (solo && notice) {
            onNotice(notice);
            onProfile(solo.profile);
          }
        }
      } else {
        car.snapshots.sample(renderTime, car.pose);
      }
      const ground = world.groundTop(car.pose.x, car.pose.z);
      car.y += (ground - car.y) * Math.min(1, seconds * 18);
    }

    const own = cars.get(localId);
    const online = !networked || now - lastSnapshot <= 1500;
    if (networked && socket) {
      // Frames without the own car: a spectator — this player already drives in another tab,
      // or the city is full (16 drivers) and the server gives a car when one is free.
      const message =
        online && own
          ? `Машин в городе · ${cars.size}`
          : online && watching === Watching.OtherTab
            ? 'Вы уже за рулём в другой вкладке — здесь только просмотр'
            : online && watching === Watching.Full
              ? 'Таксопарк заполнен — ждём свободную машину…'
              : welcomed
                ? 'Нет связи с сервером — переподключаемся…'
                : 'Подключаемся к городу…';
      if (status.textContent !== message) status.textContent = message;
      // No answer at all: say so, and offer the test drive while it keeps trying.
      const unreachable = !welcomed && now - connectedAt > unreachableMs;
      if (unreachable && entry.hidden) {
        entry.hidden = false;
        entry.classList.add('entry-down');
        entryTitle.textContent = 'Сервер недоступен';
        entryText.textContent = 'Пробуем подключиться снова… Пока можно прокатиться без сервера.';
        entryName.closest('label')!.hidden = true;
        entryGo.hidden = true;
        entrySolo.hidden = false;
      }
    }
    speed.value = String(online && own ? Math.round(velocity(own.pose) * 3.6) : 0);
    if (road && own) {
      const line = road.update(now, own.pose, velocity(own.pose));
      if (status.textContent !== line) status.textContent = line;
      if (road.zoom === 'speed') {
        const next = speedZoom(zoomStep, velocity(own.pose));
        if (next !== zoomStep) {
          zoomStep = next;
          view.setShortSide(Math.round(viewPixels * zoomFactors[zoomStep]));
        }
      }
    }

    // The camera is locked to the car's pixel-snapped position, so the car itself never
    // shimmers against the screen (the world scrolls in whole pixels instead, as in a
    // pixel-art game); only the lead ahead of the car eases.
    if (own) {
      const ahead = Math.min(0.45, 0.25 + Math.abs(own.pose.speed) / 120) * own.pose.speed;
      goal.set(Math.sin(own.pose.heading) * ahead, 0, -Math.cos(own.pose.heading) * ahead);
      if (!framed) lead.copy(goal);
      framed = true;
      lead.lerp(goal, 1 - Math.exp(-seconds * 4));
      view.snap(focus.set(own.pose.x, own.y, own.pose.z)).add(lead);
      if (!road) {
        const reach = cityMap.limit - 8;
        focus.x = THREE.MathUtils.clamp(focus.x, -reach, reach);
        focus.z = THREE.MathUtils.clamp(focus.z, -reach, reach);
      }
    }
    // A crash kicks the picture by whole pixels, less with every frame.
    shaken.copy(focus);
    const shakeLeft = 1 - (now - shakeFrom) / shakeMs;
    if (shakeLeft > 0) {
      const kick = () => Math.round((Math.random() * 2 - 1) * shakePower * shakeLeft);
      shaken.addScaledVector(view.right, kick() * unitsPerPixel);
      shaken.addScaledVector(view.up, kick() * unitsPerPixel);
    }

    for (const [id, car] of cars) {
      car.group.position.set(car.pose.x, car.y, car.pose.z);
      view.snap(car.group.position);
      car.group.rotation.y = -car.pose.heading;
      car.suspension.update(car.pose.heading, car.pose.speed, seconds);
      car.chassis.rotation.set(car.suspension.pitch, 0, car.suspension.roll);
      car.group.visible = id === localId || online;
      if (car.group.visible) {
        smoke.emit(car.pose.x, car.y, car.pose.z, car.pose.heading, car.damage, seconds);
        const { x, z, heading, speed: ahead, slip = 0 } = car.pose;
        // Only the own car's handbrake is known here; others mark by how they slide.
        const handbrake = id === localId && (keys & DriveKey.Handbrake) !== 0;
        skids.car(id, x, z, heading, ahead, slip, handbrake);
      }
    }
    traffic.update(renderTime, seconds, view, online);
    walkers.update(renderTime, now, view, online);
    markers.update(now, view, online);
    smoke.update(seconds, view);
    skids.update(seconds);

    // The shadow box follows the view, moved in whole shadow texels so shadows don't crawl.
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
    for (const car of cars.values()) {
      if (!car.tag) continue;
      point.set(car.pose.x, car.y + 2.6, car.pose.z);
      view.toScreen(point, screen);
      car.tag.style.transform = `translate(${Math.round(screen.x)}px, ${Math.round(screen.y)}px)`;
      car.tag.hidden = !car.group.visible;
    }
    markers.placeTags(view, online);

    // The HUD. A spectator (the city is full) or a page still connecting has no own car.
    const driving = online && own !== undefined;
    const damage = own ? own.damage : 0;
    const atGarage =
      driving && inZone(own.pose.x, own.pose.z, garageZone) && velocity(own.pose) < garageSpeed;
    hud.update({
      now,
      serverNow: clock,
      driving,
      damage,
      atGarage,
    });
    const atGate =
      driving &&
      networked &&
      inZone(own.pose.x, own.pose.z, stadiumZone) &&
      velocity(own.pose) < garageSpeed;
    updateRaceUi(now, atGate, (profile?.orderId ?? 0) !== 0);
    // On phones the sheet covers the controls: let go of whatever was held on them.
    if ((hud.garageOpen && !garageWasOpen) || raceUi.covering) touch.release();
    garageWasOpen = hud.garageOpen;

    // The arrow: to the destination while carrying, to the garage with a wreck, else to the
    // nearest free order.
    const target =
      driving && !hud.garageOpen
        ? road
          ? road.target(own.pose.x, own.pose.z)
          : profile?.orderId
            ? { x: profile.orderX, z: profile.orderZ, own: true }
            : damage >= 100
              ? garageCentre
              : nearest(orders, own.pose.x, own.pose.z)
        : null;
    if (target && own) {
      view.toScreen(point.set(own.pose.x, own.y, own.pose.z), from);
      view.toScreen(point.set(target.x, world.groundTop(target.x, target.z) + 2, target.z), screen);
      // On a ring round the car, clear of the screen's edges by the arrow and its label.
      const arrow = ringArrow(from, screen, viewport.clientWidth, viewport.clientHeight, 64);
      hud.setArrow({
        ...arrow,
        distance: Math.hypot(target.x - own.pose.x, target.z - own.pose.z),
        own: 'own' in target,
      });
    } else {
      hud.setArrow(null);
    }

    if (frames % 4 === 0 && !road) {
      const dots: MapDot[] = [];
      if (online) {
        for (const pose of traffic.poses()) dots.push({ ...pose, color: '#2a3033', size: 2 });
        for (const order of orders) {
          const icon = order.kind === CargoKind.Parcel ? MarkerIcon.Parcel : MarkerIcon.Passenger;
          dots.push({ x: order.x, z: order.z, color: css(markerColors[icon]), size: 4 });
        }
        for (const [id, car] of cars) {
          if (id !== localId) dots.push({ ...car.pose, color: css(car.color), size: 3 });
        }
      }
      minimap.draw(
        dots,
        driving && profile?.orderId ? { x: profile.orderX, z: profile.orderZ } : null,
        driving ? own.pose : null,
        Math.floor(now / 350) % 2 === 0
      );
    }
    requestAnimationFrame(draw);
  }
  requestAnimationFrame(draw);
  // Keep these referenced for tools that look for them (debugging in the console, browser checks).
  Object.assign(window, {
    cityDebug: {
      own: () => cars.get(localId)?.pose ?? null,
      race: () => ({
        state: race.state,
        self: race.self,
        results: race.results,
        pose: race.ownPose,
      }),
      raceMode: race,
      road,
      live: () => socket,
    },
  });
}

// The HUD's pixel art and its unit: whole device pixels, re-measured when the window changes.
installArt(document.documentElement);
const applyUnit = () => {
  const dpr = window.devicePixelRatio || 1;
  const unit = cityUnit(dpr, Math.min(innerWidth, innerHeight)) / dpr;
  document.documentElement.style.setProperty('--u', `${unit}px`);
};
applyUnit();
addEventListener('resize', applyUnit);

const status = document.querySelector<HTMLElement>('#status')!;
status.textContent = 'Строим город…';
// Let the page paint the message before the city is meshed.
setTimeout(() => {
  try {
    // `?solo&road=highway|ruins`: the grey-road experiment (roadmap day 01) instead of the city.
    const query = new URLSearchParams(location.search);
    const road = query.has('solo') && query.has('road') ? new RoadLab(query) : null;
    if (road) document.querySelector<HTMLElement>('#minimap')!.hidden = true;
    start(status, road ? { chunks: [], occluders: [], groundTop: () => 0 } : buildCity(), road);
  } catch (error) {
    status.textContent = 'Не удалось запустить 3D-графику';
    console.error(error);
  }
}, 30);
