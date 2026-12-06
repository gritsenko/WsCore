import * as THREE from 'three';
import {
  CargoKind,
  cityBridgeSource,
  CityNoticeKind,
  DriveKey,
  type CityAction,
  cityTipFlag,
  type CityCar,
  type CityDownMessage,
  type CityNotice,
  type CityOrder,
  type CityProfile,
  type CityState,
  type CityUpMessage,
} from './CityBridge';
import { CarSnapshots, CityPlayback, type CarPose } from './CityPlayback';
import {
  carRadius,
  carSpec,
  harmlessImpact,
  mapCollision,
  PredictedCar,
  type Collision,
} from './Driving';
import { edgeArrow, nearest, type Rect } from './hud/Arrow';
import { garageSpeed, inZone } from './hud/GarageRules';
import { Hud } from './hud/Hud';
import { Minimap, type MapDot } from './hud/Minimap';
import { TrafficViews, WalkerViews } from './render/Actors';
import { Markers } from './render/Markers';
import { PixelView, unitsPerPixel } from '../voxel/PixelView';
import { Smoke } from '../voxel/Smoke';
import { ghostMaterial, voxelGeometry, voxelMaterial, xrayMaterial } from '../voxel/VoxelMaterial';
import { SoloMock } from './SoloMock';
import { CarLook, carMesh, damageStep, playerLook } from './world/CarModel';
import type { MeshData } from '../voxel/Mesher';
import { markerColors, MarkerIcon } from './world/MarkerModel';
import { carPaint } from './world/Paint';
import { buildCity, cityMap, garageZone, type CityMeshes } from './world/CityWorld';
import './city.css';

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
]);
/** Where the sun comes from: high, from the back left, so shadows fall to the lower right. */
const sunDirection = new THREE.Vector3(-0.42, 0.82, -0.12).normalize();
const shadowMapSize = 2048;
/** No snapshot for this long counts as a stalled link (the server drops keys after 400 ms). */
const stallMs = 400;
/** How long a crash shakes the camera, in ms. */
const shakeMs = 300;
const css = (color: number) => `#${color.toString(16).padStart(6, '0')}`;

/** A message to the page, without the envelope's `source`. */
type UpMessage = CityUpMessage extends infer T
  ? T extends unknown
    ? Omit<T, 'source'>
    : never
  : never;

interface CarView {
  group: THREE.Group;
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

function start(status: HTMLElement, world: CityMeshes): void {
  const main = document.querySelector<HTMLElement>('main')!;
  const viewport = document.querySelector<HTMLElement>('#viewport')!;
  const tags = document.querySelector<HTMLElement>('#tags')!;
  const speed = document.querySelector<HTMLOutputElement>('#speed')!;
  const view = new PixelView(viewport);
  const canvas = view.renderer.domElement;
  canvas.tabIndex = 0;
  canvas.addEventListener('pointerdown', () => canvas.focus());

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x3d6b2c);
  scene.add(new THREE.HemisphereLight(0xcfe0ff, 0x6a5a44, 1.45));
  const sun = new THREE.DirectionalLight(0xfff0d4, 2.7);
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

  const held = new Set<string>();
  const touching = new Map<number, HTMLButtonElement>();
  const reset = () => {
    held.clear();
    for (const button of touching.values()) delete button.dataset.held;
    touching.clear();
  };
  window.addEventListener('keydown', event => {
    if (!keyboard.has(event.code) || event.altKey || event.ctrlKey || event.metaKey) return;
    event.preventDefault();
    held.add(event.code);
  });
  window.addEventListener('keyup', event => held.delete(event.code));
  window.addEventListener('blur', reset);
  document.addEventListener('visibilitychange', reset);
  for (const button of document.querySelectorAll<HTMLButtonElement>('[data-drive]')) {
    button.addEventListener('pointerdown', event => {
      button.setPointerCapture(event.pointerId);
      touching.set(event.pointerId, button);
      button.dataset.held = '';
    });
    const release = (event: PointerEvent) => {
      touching.delete(event.pointerId);
      if (![...touching.values()].includes(button)) delete button.dataset.held;
    };
    button.addEventListener('lostpointercapture', release);
  }

  const cars = new Map<number, CarView>();
  const playback = new CityPlayback();
  const query = new URLSearchParams(location.search);
  const portal = query.get('_jam_o');
  const hosted = portal !== null && parent !== window;
  const solo = hosted ? null : new SoloMock(query);
  const staticCollision = mapCollision(cityMap.limit, [...cityMap.buildings, ...cityMap.props]);
  let local: PredictedCar | null = null;
  let localId = -1;
  let lastSnapshot = -Infinity;
  let timed = false;
  let profile: CityProfile | null = null;
  let orders: readonly CityOrder[] = [];
  let shakeFrom = -Infinity;
  let shakePower = 0;

  const send = (message: UpMessage) => {
    if (hosted) parent.postMessage({ source: cityBridgeSource, ...message }, portal);
  };
  const shake = (now: number, pixels: number) => {
    shakeFrom = now;
    shakePower = Math.min(7, Math.max(2, pixels));
  };
  /** The server's clock; the solo drive's clock is the page's. */
  const serverNow = (now: number) => {
    const time = hosted && timed ? playback.serverNow(now) : now;
    return Number.isFinite(time) ? time : now;
  };

  function onNotice(notice: CityNotice): void {
    const now = performance.now();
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
    hud.setProfile(next);
    markers.setDestination(next.orderId ? { x: next.orderX, z: next.orderZ } : null);
  }

  const hud = new Hud(main, {
    act(action: CityAction, arg: number) {
      if (solo) {
        onNotice(solo.act(action, arg, performance.now()));
        onProfile(solo.profile);
      } else {
        send({ action: { action, arg } });
      }
    },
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
    group.add(xray, body);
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
    // Outside the portal: a solo test drive, no server.
    status.textContent = 'Тестовый заезд. Чтобы ездить вместе, откройте игру на витрине TOX';
    localId = 0;
    local = new PredictedCar(solo.start);
    addCar(localId, carPaint(0, localId), CarLook.Taxi, null);
    onProfile(solo.profile);
  }

  function onState(state: CityState): void {
    const { cars: states, clientId, serverTimeMs } = state;
    const now = performance.now();
    const hasServerTime = typeof serverTimeMs === 'number' && Number.isFinite(serverTimeMs);
    if (localId !== clientId || hasServerTime !== timed || now - lastSnapshot > 1000) {
      for (const [id, car] of cars) drop(id, car);
      traffic.clear();
      walkers.clear();
      smoke.clear();
      localId = clientId;
      timed = hasServerTime;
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

  window.addEventListener('message', event => {
    if (!hosted || event.origin !== portal || event.source !== parent) return;
    const data = event.data as Partial<CityDownMessage> | null;
    if (!data || data.source !== cityBridgeSource) return;
    if ('state' in data && data.state) onState(data.state);
    else if ('profile' in data && data.profile) onProfile(data.profile);
    else if ('notice' in data && data.notice) onNotice(data.notice);
  });
  // The page answers with the latest profile (it may have come before this frame loaded).
  send({ hello: true });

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

  const focus = new THREE.Vector3(-39, 0, 45);
  const shaken = new THREE.Vector3();
  const goal = new THREE.Vector3();
  const lead = new THREE.Vector3();
  const shadowFocus = new THREE.Vector3();
  const point = new THREE.Vector3();
  const screen = { x: 0, y: 0 };
  const from = { x: 0, y: 0 };
  const coarse = matchMedia('(any-pointer: coarse)');
  let lastSent = -Infinity;
  let previousKeys = 0;
  let previousFrame = performance.now();
  let framed = false;
  let frames = 0;
  let lastSolo = -Infinity;
  let garageWasOpen = false;
  let panels: Rect[] = [];
  const garageCentre = {
    x: (garageZone.minX + garageZone.maxX) / 2,
    z: (garageZone.minZ + garageZone.maxZ) / 2,
  };

  function draw(now: number): void {
    const seconds = Math.min(0.1, Math.max(0, (now - previousFrame) / 1000));
    previousFrame = now;
    frames++;
    let keys = 0;
    for (const code of held) keys |= keyboard.get(code) ?? 0;
    for (const button of touching.values()) keys |= Number(button.dataset.drive);
    // Every change goes at once (the portal page keeps the latest if they come too fast), and
    // the keys are repeated every 100 ms: the server forgets them after 0.4 s of silence.
    if (hosted && (now - lastSent >= 100 || keys !== previousKeys)) {
      send({ keys });
      lastSent = now;
      previousKeys = keys;
    }

    if (solo && now - lastSolo >= 66) {
      // The mock's world comes in "frames" too, so it is played back like the server's.
      lastSolo = now;
      if (playback.observe(now, now)) populate(now, solo.frame(now));
      const own = cars.get(localId);
      const { selectedCar, damage } = solo.profile;
      if (own) dress(own, own.color, selectedCar, damage[selectedCar]);
      local?.setCar(selectedCar, damage[selectedCar]);
    }

    const renderTime = playback.renderTime(now);
    const clock = serverNow(now);
    const delay = clock - renderTime;
    trafficAhead = Number.isFinite(delay) ? Math.min(0.5, Math.max(0, delay / 1000)) : 0;
    for (const [id, car] of cars) {
      if (id === localId && local) {
        // Snapshots stopped (a stalled link): our keys are not reaching the server either, and
        // it lets go of them after 0.4 s, so let go here too rather than drive on alone.
        local.advance(seconds, hosted && now - lastSnapshot > stallMs ? 0 : keys, collision);
        local.pose(car.pose);
        // A crash is felt at once, from the prediction — the server's word comes later.
        const impact = local.takeImpact();
        if (impact >= harmlessImpact) {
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
    const online = !hosted || now - lastSnapshot <= 1500;
    if (hosted) {
      // Frames without the own car: a spectator — the city is full (16 drivers), or this
      // user already drives in another tab. The server gives a car when a seat is free.
      const message =
        online && own
          ? `Машин в городе · ${cars.size}`
          : online
            ? 'Вы уже за рулём в другой вкладке или таксопарк заполнен — ждём свободную машину…'
            : 'Подключаемся к городу…';
      if (status.textContent !== message) status.textContent = message;
    }
    speed.value = String(online && own ? Math.round(Math.abs(own.pose.speed) * 3.6) : 0);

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
      const reach = cityMap.limit - 8;
      focus.x = THREE.MathUtils.clamp(focus.x, -reach, reach);
      focus.z = THREE.MathUtils.clamp(focus.z, -reach, reach);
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
      car.group.visible = id === localId || online;
      if (car.group.visible)
        smoke.emit(car.pose.x, car.y, car.pose.z, car.pose.heading, car.damage, seconds);
    }
    traffic.update(renderTime, seconds, view, online);
    walkers.update(renderTime, now, view, online);
    markers.update(now, view, online);
    smoke.update(seconds, view);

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
      driving &&
      inZone(own.pose.x, own.pose.z, garageZone) &&
      Math.abs(own.pose.speed) < garageSpeed;
    hud.update({
      now,
      serverNow: clock,
      driving,
      damage,
      paint: own?.color ?? carPaint(0, 0),
      atGarage,
    });
    if (hud.garageOpen && !garageWasOpen) {
      // On phones the sheet covers the buttons: let go of whatever was held on them.
      for (const button of touching.values()) delete button.dataset.held;
      touching.clear();
    }
    garageWasOpen = hud.garageOpen;

    // The arrow: to the destination while carrying, to the garage with a wreck, else to the
    // nearest free order.
    const target =
      driving && !hud.garageOpen
        ? profile?.orderId
          ? { x: profile.orderX, z: profile.orderZ, own: true }
          : damage >= 100
            ? garageCentre
            : nearest(orders, own.pose.x, own.pose.z)
        : null;
    if (target && own) {
      view.toScreen(point.set(own.pose.x, own.y, own.pose.z), from);
      view.toScreen(point.set(target.x, world.groundTop(target.x, target.z) + 2, target.z), screen);
      if (frames % 20 === 1) panels = hud.panels();
      const arrow = edgeArrow(
        from,
        screen,
        viewport.clientWidth,
        viewport.clientHeight,
        { left: 30, right: 30, top: 30, bottom: coarse.matches ? 104 : 56 },
        panels
      );
      hud.setArrow({
        ...arrow,
        distance: Math.hypot(target.x - own.pose.x, target.z - own.pose.z),
        own: 'own' in target,
      });
    } else {
      hud.setArrow(null);
    }

    if (frames % 4 === 0) {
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
}

const status = document.querySelector<HTMLElement>('#status')!;
status.textContent = 'Строим город…';
// Let the page paint the message before the city is meshed.
setTimeout(() => {
  try {
    start(status, buildCity());
  } catch (error) {
    status.textContent = 'Не удалось запустить 3D-графику';
    console.error(error);
  }
}, 30);
