import * as THREE from 'three';
import { cityBridgeSource, DriveKey, type CityCar, type CityState } from './CityBridge';
import { CarSnapshots, CityPlayback, type CarPose } from './CityPlayback';
import { carRadius, mapCollision, PredictedCar, type Collision } from './Driving';
import { PixelView } from './render/PixelView';
import { voxelGeometry, voxelMaterial, xrayMaterial } from './render/VoxelMaterial';
import { taxiMesh } from './world/CarModel';
import type { MeshData } from './voxel/Mesher';
import { carPaint } from './world/Paint';
import { buildCity, cityMap, type CityMeshes } from './world/CityWorld';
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

interface CarView {
  group: THREE.Group;
  body: THREE.Mesh;
  xray: THREE.Mesh;
  color: number;
  tag: HTMLElement | null;
  name: string | null;
  snapshots: CarSnapshots;
  pose: CarPose;
  y: number;
}

function start(status: HTMLElement, world: CityMeshes): void {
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

  const geometries = new Map<number, THREE.BufferGeometry>();
  const carGeometry = (color: number) => {
    let geometry = geometries.get(color);
    if (!geometry) {
      geometry = voxelGeometry(taxiMesh(color));
      geometries.set(color, geometry);
    }
    return geometry;
  };
  const ownXray = xrayMaterial(0xffd45a);
  const otherXray = xrayMaterial(0xf4ead2);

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
  const portal = new URLSearchParams(location.search).get('_jam_o');
  const hosted = portal !== null && parent !== window;
  const staticCollision = mapCollision(cityMap.limit, [...cityMap.buildings, ...cityMap.props]);
  let local: PredictedCar | null = null;
  let localId = -1;
  let lastSnapshot = -Infinity;
  let timed = false;

  function addCar(id: number, color: number, name: string | null): CarView {
    const group = new THREE.Group();
    const geometry = carGeometry(color);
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
    const view: CarView = {
      group,
      body,
      xray,
      color,
      tag,
      name,
      snapshots: new CarSnapshots(),
      pose: { x: 0, z: 0, heading: 0, speed: 0 },
      y: 0,
    };
    cars.set(id, view);
    return view;
  }

  function drop(id: number, view: CarView): void {
    scene.remove(view.group);
    view.tag?.remove();
    cars.delete(id);
    if (id === localId) local = null;
  }

  if (!hosted) {
    // Outside the portal: a solo test drive, no server.
    status.textContent = 'Тестовый заезд. Чтобы ездить вместе, откройте игру на витрине TOX';
    localId = 0;
    local = new PredictedCar({ x: -39, z: 45, heading: Math.PI / 2, speed: 0 });
    addCar(localId, carPaint(0, localId), null);
  }

  window.addEventListener('message', event => {
    if (!hosted || event.origin !== portal || event.source !== parent) return;
    if (event.data?.source !== cityBridgeSource || !event.data.state) return;
    const { cars: states, clientId, serverTimeMs } = event.data.state as CityState;
    const now = performance.now();
    const hasServerTime = typeof serverTimeMs === 'number' && Number.isFinite(serverTimeMs);
    if (localId !== clientId || hasServerTime !== timed || now - lastSnapshot > 1000) {
      for (const [id, view] of cars) drop(id, view);
      localId = clientId;
      timed = hasServerTime;
      playback.reset();
    }
    const time = hasServerTime ? serverTimeMs : now;
    if (!playback.observe(time, now)) return;
    lastSnapshot = now;
    const active = new Set(states.map(car => car.clientId));
    for (const [id, view] of cars) {
      if (!active.has(id)) drop(id, view);
    }

    for (const state of states) {
      const id = state.clientId;
      const own = id === localId;
      // Everyone, the driver included, sees a car in the paint the server gave it.
      const color = carPaint(state.color, id);
      const view = cars.get(id) ?? addCar(id, color, state.name);
      if (view.color !== color) {
        view.color = color;
        view.body.geometry = view.xray.geometry = carGeometry(color);
      }
      if (view.tag && view.name !== state.name) {
        view.name = state.name;
        view.tag.textContent = state.name || 'Водитель';
      }
      if (own) {
        if (local) local.reconcile(state, hasServerTime ? serverTimeMs : undefined);
        else local = new PredictedCar(state);
      } else {
        view.snapshots.push(time, state as CityCar);
      }
    }
  });

  // Other cars, as the local car sees them: where they are drawn right now.
  const collision: Collision = (x, z) => {
    let depth = staticCollision(x, z);
    for (const [id, { pose }] of cars) {
      if (id !== localId)
        depth = Math.max(depth, 2 * carRadius - Math.hypot(x - pose.x, z - pose.z));
    }
    return depth;
  };

  const focus = new THREE.Vector3(-39, 0, 45);
  const goal = new THREE.Vector3();
  const lead = new THREE.Vector3();
  const shadowFocus = new THREE.Vector3();
  const point = new THREE.Vector3();
  const screen = { x: 0, y: 0 };
  let lastSent = -Infinity;
  let previousKeys = 0;
  let previousFrame = performance.now();
  let framed = false;

  function draw(now: number): void {
    const seconds = Math.min(0.1, Math.max(0, (now - previousFrame) / 1000));
    previousFrame = now;
    let keys = 0;
    for (const code of held) keys |= keyboard.get(code) ?? 0;
    for (const button of touching.values()) keys |= Number(button.dataset.drive);
    // Every change goes at once (the portal page keeps the latest if they come too fast), and
    // the keys are repeated every 100 ms: the server forgets them after 0.4 s of silence.
    if (hosted && (now - lastSent >= 100 || keys !== previousKeys)) {
      parent.postMessage({ source: cityBridgeSource, keys }, portal);
      lastSent = now;
      previousKeys = keys;
    }

    const renderTime = playback.renderTime(now);
    for (const [id, car] of cars) {
      if (id === localId && local) {
        // Snapshots stopped (a stalled link): our keys are not reaching the server either, and
        // it lets go of them after 0.4 s, so let go here too rather than drive on alone.
        local.advance(seconds, hosted && now - lastSnapshot > stallMs ? 0 : keys, collision);
        local.pose(car.pose);
      } else {
        car.snapshots.sample(renderTime, car.pose);
      }
      const ground = world.groundTop(car.pose.x, car.pose.z);
      car.y += (ground - car.y) * Math.min(1, seconds * 18);
    }

    const own = cars.get(localId);
    const online = !hosted || now - lastSnapshot <= 1500;
    if (hosted) {
      const message =
        online && own
          ? `Машин в городе · ${cars.size}`
          : online && cars.size >= 16
            ? 'Таксопарк заполнен. Ожидаем свободную машину…'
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

    for (const [id, car] of cars) {
      car.group.position.set(car.pose.x, car.y, car.pose.z);
      view.snap(car.group.position);
      car.group.rotation.y = -car.pose.heading;
      car.group.visible = id === localId || online;
    }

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

    view.render(scene, focus);
    for (const car of cars.values()) {
      if (!car.tag) continue;
      point.set(car.pose.x, car.y + 2.6, car.pose.z);
      view.toScreen(point, screen);
      car.tag.style.transform = `translate(${Math.round(screen.x)}px, ${Math.round(screen.y)}px)`;
      car.tag.hidden = !car.group.visible;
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
