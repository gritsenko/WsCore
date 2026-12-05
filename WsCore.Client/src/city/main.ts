import * as THREE from 'three';
import { cityBridgeSource, DriveKey, type CityCar, type CityState } from './CityBridge';
import { CarSnapshots, CityPlayback, type CarPose } from './CityPlayback';
import { carBearing, snapPixel } from './CarVoxels';
import { CarAtlas, voxelCarMaterial } from './CarView';
import { buildDistrict, label } from './DistrictView';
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
const colors = [0x499c99, 0xcb6951, 0x7d8ec7, 0xa2a356, 0xb47caa];
const renderShortEdge = 180;
const cameraHalfShortEdge = 13;
const cameraHeight = 62;
const cameraDepth = 24;
const cameraDistance = Math.hypot(cameraHeight, cameraDepth);
const groundProjection = cameraHeight / cameraDistance;

interface CarView {
  model: THREE.Sprite;
  color: number;
  tag: THREE.Sprite;
  state: CityCar;
  snapshots: CarSnapshots;
  pose: CarPose;
}

function start(status: HTMLElement): void {
  const viewport = document.querySelector<HTMLElement>('#viewport')!;
  const speed = document.querySelector<HTMLOutputElement>('#speed')!;
  const renderer = new THREE.WebGLRenderer({ antialias: false });
  const canvas = renderer.domElement;
  viewport.appendChild(canvas);
  canvas.tabIndex = 0;
  canvas.addEventListener('pointerdown', () => canvas.focus());
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x151f21);
  scene.add(new THREE.HemisphereLight(0xffecd0, 0x3e5a67, 1.65));
  const sun = new THREE.DirectionalLight(0xffc28d, 1.6);
  sun.position.set(-30, 55, 24);
  scene.add(sun);
  buildDistrict(scene);

  const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 200);
  const cameraFocus = new THREE.Vector3();
  const carAtlas = new CarAtlas(groundProjection, cameraDepth / cameraDistance);
  let worldUnitsPerPixel = 1;
  function resize(): void {
    const { clientWidth: width, clientHeight: height } = viewport;
    if (!width || !height) return;
    // Scale completed pixels by an integer. Clip the few excess edge pixels
    // when the viewport isn't an exact multiple of the low-resolution buffer.
    const scale = Math.max(1, Math.round(Math.min(width, height) / renderShortEdge));
    const renderWidth = Math.ceil(width / scale);
    const renderHeight = Math.ceil(height / scale);
    renderer.setSize(renderWidth, renderHeight, false);
    canvas.style.width = `${renderWidth * scale}px`;
    canvas.style.height = `${renderHeight * scale}px`;
    canvas.style.left = `${Math.floor((width - renderWidth * scale) / 2)}px`;
    canvas.style.top = `${Math.floor((height - renderHeight * scale) / 2)}px`;

    worldUnitsPerPixel = (2 * cameraHalfShortEdge) / Math.min(renderWidth, renderHeight);
    carAtlas.resize(worldUnitsPerPixel);
    const halfX = (renderWidth * worldUnitsPerPixel) / 2;
    const halfY = (renderHeight * worldUnitsPerPixel) / 2;
    camera.left = -halfX;
    camera.right = halfX;
    camera.top = halfY;
    camera.bottom = -halfY;
    camera.updateProjectionMatrix();
  }
  new ResizeObserver(resize).observe(viewport);
  resize();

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
  let localId = -1;
  let lastSnapshot = -Infinity;
  let timed = false;
  const target = new THREE.Vector3(-25, 0, 43);
  if (!hosted) status.textContent = 'Для заезда откройте игру на витрине TOX';

  function drop(id: number, view: CarView): void {
    view.tag.material.map?.dispose();
    view.tag.material.dispose();
    view.model.material.dispose();
    scene.remove(view.model, view.tag);
    cars.delete(id);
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
      const { clientId: id, name, heading } = state;
      const existing = cars.get(id);
      if (existing) {
        if (existing.state.name !== name) {
          existing.tag.material.map?.dispose();
          existing.tag.material.map = label(name || 'Водитель', '#f4e7cd', '#1b2829');
        }
        existing.state = state;
        existing.snapshots.push(time, state);
        continue;
      }

      const color = id === localId ? 0xf6b840 : colors[id % colors.length];
      const map = carAtlas.frame(color, carBearing(heading));
      const model = new THREE.Sprite(voxelCarMaterial(map, camera.far - camera.near));
      const tag = new THREE.Sprite(
        new THREE.SpriteMaterial({
          map: label(name || 'Водитель', '#f4e7cd', '#1b2829'),
          transparent: true,
        })
      );
      tag.scale.set(6, 1.5, 1);
      tag.visible = id !== localId;
      scene.add(model, tag);
      const snapshots = new CarSnapshots();
      snapshots.push(time, state);
      cars.set(id, { model, color, tag, state, snapshots, pose: { ...state } });
    }
  });

  let lastSent = -Infinity;
  let previousKeys = 0;
  function draw(now: number): void {
    let keys = 0;
    for (const code of held) keys |= keyboard.get(code) ?? 0;
    for (const button of touching.values()) keys |= Number(button.dataset.drive);
    if (hosted && (now - lastSent >= 100 || (keys !== previousKeys && now - lastSent >= 35))) {
      parent.postMessage({ source: cityBridgeSource, keys }, portal);
      lastSent = now;
      previousKeys = keys;
    }

    const renderTime = playback.renderTime(now);
    for (const { snapshots, pose } of cars.values()) snapshots.sample(renderTime, pose);

    const local = cars.get(localId);
    const online = now - lastSnapshot <= 1500;
    if (local) target.set(local.pose.x, 0, local.pose.z);
    if (hosted) {
      const message =
        online && local
          ? `Машин в городе · ${cars.size}`
          : online && cars.size >= 16
            ? 'Таксопарк заполнен. Ожидаем свободную машину…'
            : 'Подключаемся к городу…';
      if (status.textContent !== message) status.textContent = message;
    }
    speed.value = String(online && local ? Math.round(Math.abs(local.pose.speed) * 3.6) : 0);
    // Keep the static world on the same raster grid while the camera follows the car.
    const depthPerPixel = worldUnitsPerPixel / groundProjection;
    cameraFocus.set(
      Math.round(target.x / worldUnitsPerPixel) * worldUnitsPerPixel,
      0,
      Math.round(target.z / depthPerPixel) * depthPerPixel
    );
    camera.position.set(cameraFocus.x, cameraHeight, cameraFocus.z + cameraDepth);
    camera.lookAt(cameraFocus);
    for (const { model, color, tag, pose } of cars.values()) {
      const map = carAtlas.frame(color, carBearing(pose.heading));
      if (model.material.map !== map) model.material.map = map;
      const worldSize = map.image.width * worldUnitsPerPixel;
      model.scale.set(worldSize, worldSize, 1);
      model.position.set(
        cameraFocus.x +
          snapPixel((pose.x - cameraFocus.x) / worldUnitsPerPixel, canvas.width) *
            worldUnitsPerPixel,
        0,
        cameraFocus.z +
          snapPixel((pose.z - cameraFocus.z) / depthPerPixel, canvas.height) * depthPerPixel
      );
      tag.position.set(model.position.x, 2.4, model.position.z + 1.8);
    }
    renderer.render(scene, camera);
    requestAnimationFrame(draw);
  }
  requestAnimationFrame(draw);
}

const status = document.querySelector<HTMLElement>('#status')!;
try {
  start(status);
} catch (error) {
  status.textContent = 'Не удалось запустить 3D-графику';
  console.error(error);
}
